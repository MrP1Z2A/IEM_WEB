import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { jsPDF } from 'jspdf';
import { supabase } from '../supabaseClient';
import { getCurrentTenantContext, withSchoolId, withSchoolIdRows } from '../services/tenantService';
import { useSignedFileUrl } from '../../shared/storage/signedFiles';

type FinanceView = 'payment' | 'payment-assign' | 'payment-history' | 'student-finance-status' | 'cash-records' | 'payment-qr';

type AppStudent = {
  id: string;
  name: string;
  email?: string;
};

type PaymentStatus = 'paid' | 'pending' | 'overdue';

type StudentPayment = {
  id: string;
  student_id: string;
  amount_mmk: number;
  payment_date: string;
  due_date: string | null;
  status: PaymentStatus;
  note: string | null;
  created_at: string;
  receipt_url?: string | null;
  receipt_status?: string | null;
  receipt_uploaded_at?: string | null;
};

type StudentCourseLink = {
  student_id: string;
  class_id: string;
  class_course_id: string;
};

type AppCourse = {
  id: string;
  name: string;
  class_id: string;
};

type CashOutRecord = {
  id: string;
  amount_mmk: number;
  record_date: string;
  category: string;
  note: string | null;
  created_at: string;
};

type CashLedgerEntry = {
  id: string;
  entry_type: 'in' | 'out';
  amount_mmk: number;
  record_date: string;
  title: string;
  subtitle: string;
  note: string | null;
  created_at: string;
};

type PaymentFinanceHubProps = {
  view: FinanceView;
  schoolId: string | undefined;
};

const getTodayIso = () => new Date().toISOString().slice(0, 10);
const toIsoDate = (value: string | null | undefined) => {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
};

const isCashRecordsSchemaMissing = (message?: string | null) => {
  const text = String(message || '').toLowerCase();
  return text.includes('cash_records') && (
    /relation|does not exist|column/.test(text)
    || text.includes('could not find the table')
    || text.includes('schema cache')
  );
};

const formatMMK = (value: number) => {
  const amount = Number(value || 0);
  if (Math.abs(amount) >= 1_000_000_000) {
    const inBillions = amount / 1_000_000_000;
    return `${inBillions.toFixed(2).replace(/\.00$/, '')}B MMK`;
  }
  return `${Math.round(amount).toLocaleString('en-US')} MMK`;
};

const amountToWords = (value: number) => {
  const ones = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const convertBelowThousand = (num: number): string => {
    const parts: string[] = [];
    if (num >= 100) {
      parts.push(`${ones[Math.floor(num / 100)]} Hundred`);
      num %= 100;
    }
    if (num >= 20) {
      parts.push(tens[Math.floor(num / 10)]);
      if (num % 10) parts.push(ones[num % 10]);
      return parts.join(' ');
    }
    if (num >= 10) {
      parts.push(teens[num - 10]);
      return parts.join(' ');
    }
    if (num > 0) {
      parts.push(ones[num]);
    }
    return parts.join(' ');
  };

  const amount = Math.max(0, Math.round(Number(value || 0)));
  if (amount === 0) return 'Zero Kyats';

  const groups = [
    { value: 1_000_000_000, label: 'Billion' },
    { value: 1_000_000, label: 'Million' },
    { value: 1_000, label: 'Thousand' },
    { value: 1, label: '' },
  ];

  let remaining = amount;
  const words: string[] = [];

  groups.forEach(group => {
    if (remaining < group.value) return;
    const groupValue = Math.floor(remaining / group.value);
    if (groupValue > 0) {
      const chunk = convertBelowThousand(groupValue);
      words.push(group.label ? `${chunk} ${group.label}` : chunk);
      remaining %= group.value;
    }
  });

  return `${words.join(' ')} Kyats`;
};

const PaymentFinanceHub: React.FC<PaymentFinanceHubProps> = ({ view, schoolId }) => {
  const [students, setStudents] = useState<AppStudent[]>([]);
  // Students that were deleted but still have payment history (name snapshot).
  const [deletedPaymentStudents, setDeletedPaymentStudents] = useState<AppStudent[]>([]);
  const [payments, setPayments] = useState<StudentPayment[]>([]);
  const [cashOutRecords, setCashOutRecords] = useState<CashOutRecord[]>([]);
  const [studentCourseLinks, setStudentCourseLinks] = useState<StudentCourseLink[]>([]);
  const [courseRows, setCourseRows] = useState<AppCourse[]>([]);
  const [classesMap, setClassesMap] = useState<Map<string, string>>(new Map());
  const [coursesMap, setCoursesMap] = useState<Map<string, string>>(new Map());
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isCashRecordsSchemaReady, setIsCashRecordsSchemaReady] = useState(true);
  const [collectingStudentId, setCollectingStudentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [cashSearchQuery, setCashSearchQuery] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [assignAmountMmk, setAssignAmountMmk] = useState('');
  const [assignDueDate, setAssignDueDate] = useState(() => getTodayIso());
  const [assignNote, setAssignNote] = useState('');
  const [assignClassFilter, setAssignClassFilter] = useState('');
  const [assignCourseFilter, setAssignCourseFilter] = useState('');
  const [financeStatusTab, setFinanceStatusTab] = useState<'all' | 'pending'>('all');
  const [historyTab, setHistoryTab] = useState<'pending' | 'paid'>('pending');
  const [viewingReceiptUrl, setViewingReceiptUrl] = useState<string | null>(null);
  // Receipts and the school QR are private files (Phase 3d): shown via signed links.
  const viewingReceiptSrc = useSignedFileUrl(viewingReceiptUrl);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);
  const [verificationNote, setVerificationNote] = useState<string>('');

  const [formData, setFormData] = useState({
    student_id: '',
    amount_mmk: '',
    payment_date: getTodayIso(),
    status: 'paid' as PaymentStatus,
    note: '',
  });
  const [cashOutFormData, setCashOutFormData] = useState({
    amount_mmk: '',
    record_date: getTodayIso(),
    category: '',
    note: '',
  });

  // School Payment QR state
  const [qrRecord, setQrRecord] = useState<{
    id?: string;
    qr_image_url: string;
    bank_name?: string;
    account_name?: string;
    account_number?: string;
    note?: string;
    is_locked?: boolean;
    created_at?: string;
  } | null>(null);
  const qrImageSrc = useSignedFileUrl(qrRecord?.qr_image_url);

  const [qrBankName, setQrBankName] = useState('KBZPay / CB Pay / WavePay');
  const [qrAccountName, setQrAccountName] = useState('');
  const [qrAccountNumber, setQrAccountNumber] = useState('');
  const [qrNote, setQrNote] = useState('');
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [isUploadingQr, setIsUploadingQr] = useState(false);

  const fetchSchoolQr = useCallback(async () => {
    if (!schoolId) return;
    try {
      const { data, error } = await supabase
        .from('school_payment_qrs')
        .select('*')
        .eq('school_id', schoolId)
        .maybeSingle();

      if (!error && data) {
        setQrRecord(data);
        if (data.bank_name) setQrBankName(data.bank_name);
        if (data.account_name) setQrAccountName(data.account_name);
        if (data.account_number) setQrAccountNumber(data.account_number);
        if (data.note) setQrNote(data.note);
      } else {
        setQrRecord(null);
      }
    } catch {
      setQrRecord(null);
    }
  }, [schoolId]);

  useEffect(() => {
    void fetchSchoolQr();
  }, [fetchSchoolQr]);

  const handleUploadSchoolQr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schoolId) return;
    if (qrRecord && qrRecord.is_locked) {
      setError('School Payment QR is locked. It can only be reset directly in Supabase.');
      return;
    }

    if (!qrFile && !qrRecord) {
      setError('Please select a QR code image to upload.');
      return;
    }

    setIsUploadingQr(true);
    setError(null);
    setStatus(null);

    try {
      let publicUrl = qrRecord?.qr_image_url || '';
      if (qrFile) {
        const fileExt = qrFile.name.split('.').pop();
        const fileName = `school_qrs/${schoolId}_${Date.now()}.${fileExt}`;
        const { error: uploadErr } = await supabase.storage
          .from('payment_receipts')
          .upload(fileName, qrFile, { upsert: true });

        if (uploadErr) throw uploadErr;

        const { data: urlData } = supabase.storage.from('payment_receipts').getPublicUrl(fileName);
        publicUrl = urlData.publicUrl;
      }

      const payload = {
        school_id: schoolId,
        qr_image_url: publicUrl,
        bank_name: qrBankName || 'KBZPay / CB Pay / WavePay',
        account_name: qrAccountName,
        account_number: qrAccountNumber,
        note: qrNote,
        is_locked: true,
        updated_at: new Date().toISOString()
      };

      const { error: upsertErr } = await supabase
        .from('school_payment_qrs')
        .upsert([payload], { onConflict: 'school_id' });

      if (upsertErr) throw upsertErr;

      setStatus('Official School Payment QR Code uploaded and locked successfully! It will now display on the Parent Checkout page.');
      await fetchSchoolQr();
    } catch (err: any) {
      setError(err?.message || 'Failed to save Payment QR code.');
    } finally {
      setIsUploadingQr(false);
    }
  };

  const studentMap = useMemo(() => {
    const map = new Map<string, AppStudent>();
    deletedPaymentStudents.forEach(student => map.set(student.id, student));
    students.forEach(student => map.set(student.id, student));
    return map;
  }, [students, deletedPaymentStudents]);

  const studentAcademicMap = useMemo(() => {
    const map = new Map<string, { className: string; courseName: string }>();

    studentCourseLinks.forEach(link => {
      if (!link.student_id || map.has(link.student_id)) return;
      map.set(link.student_id, {
        className: classesMap.get(link.class_id) || 'Unassigned Class',
        courseName: coursesMap.get(link.class_course_id) || 'Unassigned Course',
      });
    });

    return map;
  }, [studentCourseLinks, classesMap, coursesMap]);

  const studentAcademicIdMap = useMemo(() => {
    const map = new Map<string, { classIds: Set<string>; courseIds: Set<string> }>();

    studentCourseLinks.forEach(link => {
      if (!link.student_id) return;
      const current = map.get(link.student_id) || { classIds: new Set<string>(), courseIds: new Set<string>() };
      if (link.class_id) current.classIds.add(link.class_id);
      if (link.class_course_id) current.courseIds.add(link.class_course_id);
      map.set(link.student_id, current);
    });

    return map;
  }, [studentCourseLinks]);

  const getStudentAcademic = (studentId: string) => {
    const data = studentAcademicMap.get(studentId);
    if (!data) {
      return {
        className: 'Unassigned Class',
        courseName: 'Unassigned Course',
      };
    }

    return data;
  };

  const getStudentAcademicIds = (studentId: string) => {
    const data = studentAcademicIdMap.get(studentId);
    if (!data) {
      return {
        classIds: new Set<string>(),
        courseIds: new Set<string>(),
      };
    }

    return data;
  };

  const matchesStudentSearch = (studentId: string) => {
    const q = studentSearchQuery.trim().toLowerCase();
    if (!q) return true;
    const student = studentMap.get(studentId);
    const name = String(student?.name || studentId).toLowerCase();
    const email = String(student?.email || '').toLowerCase();
    return name.includes(q) || email.includes(q);
  };

  const filteredStudents = useMemo(
    () => students.filter(student => matchesStudentSearch(student.id)),
    [students, studentSearchQuery, studentMap]
  );

  const assignClassOptions = useMemo(() => {
    const uniqueIds = new Set<string>();
    studentCourseLinks.forEach(link => {
      if (link.class_id) uniqueIds.add(link.class_id);
    });

    return Array.from(uniqueIds)
      .map(id => ({ id, name: classesMap.get(id) || id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [studentCourseLinks, classesMap]);

  const assignCourseOptions = useMemo(() => {
    if (!assignClassFilter) return [];

    return courseRows
      .filter(course => course.class_id === assignClassFilter)
      .map(course => ({ id: course.id, name: course.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [courseRows, assignClassFilter]);

  const filteredStudentsForAssign = useMemo(
    () => filteredStudents.filter(student => {
      const academicIds = getStudentAcademicIds(student.id);
      if (assignClassFilter && !academicIds.classIds.has(assignClassFilter)) return false;
      if (assignCourseFilter && !academicIds.courseIds.has(assignCourseFilter)) return false;
      return true;
    }),
    [filteredStudents, assignClassFilter, assignCourseFilter, studentAcademicIdMap]
  );

  const areAllFilteredStudentsSelected = filteredStudentsForAssign.length > 0
    && filteredStudentsForAssign.every(student => selectedStudentIds.includes(student.id));

  useEffect(() => {
    setAssignCourseFilter('');
  }, [assignClassFilter]);

  const loadData = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const [studentsResult, paymentsResult, classesResult, coursesResult, linksResult] = await Promise.all([
        supabase
          .from('students')
          .select('id, name, email')
          .eq('school_id', schoolId)
          .order('created_at', { ascending: false }),
        supabase
          .from('student_payments')
          .select('*')
          .eq('school_id', schoolId)
          .order('created_at', { ascending: false }),
        supabase
          .from('classes')
          .select('id, name')
          .eq('school_id', schoolId),
        supabase
          .from('class_courses')
          .select('id, name, class_id')
          .eq('school_id', schoolId),
        supabase
          .from('class_course_students')
          .select('student_id, class_id, class_course_id, created_at')
          .eq('school_id', schoolId)
          .order('created_at', { ascending: true }),
      ]);

      if (studentsResult.error) throw studentsResult.error;
      if (paymentsResult.error) throw paymentsResult.error;
      if (classesResult.error) throw classesResult.error;
      if (coursesResult.error) throw coursesResult.error;
      if (linksResult.error) throw linksResult.error;

      const studentRows = (studentsResult.data || []).map((row: any) => ({
        id: String(row.id),
        name: String(row.name || row.full_name || row.id),
        email: row.email ? String(row.email) : '',
      }));

      const paymentRows = (paymentsResult.data || []).map((row: any) => ({
        id: String(row.id),
        student_id: String(row.student_id || ''),
        amount_mmk: Number(row.amount_mmk || 0),
        payment_date: String(row.payment_date || row.created_at || getTodayIso()),
        due_date: row.due_date ? String(row.due_date) : null,
        status: (String(row.status || 'paid').toLowerCase() as PaymentStatus),
        note: row.note ? String(row.note) : null,
        created_at: String(row.created_at || new Date().toISOString()),
        receipt_url: row.receipt_url ? String(row.receipt_url) : null,
        receipt_status: row.receipt_status ? String(row.receipt_status) : null,
        receipt_uploaded_at: row.receipt_uploaded_at ? String(row.receipt_uploaded_at) : null,
      }));

      const nextClassesMap = new Map<string, string>();
      (classesResult.data || []).forEach((row: any) => {
        nextClassesMap.set(String(row.id), String(row.name || row.id));
      });

      const nextCoursesMap = new Map<string, string>();
      const nextCourseRows: AppCourse[] = [];
      (coursesResult.data || []).forEach((row: any) => {
        nextCoursesMap.set(String(row.id), String(row.name || row.id));
        nextCourseRows.push({
          id: String(row.id),
          name: String(row.name || row.id),
          class_id: String(row.class_id || ''),
        });
      });

      const linkRows = (linksResult.data || []).map((row: any) => ({
        student_id: String(row.student_id || ''),
        class_id: String(row.class_id || ''),
        class_course_id: String(row.class_course_id || ''),
      })).filter((row: StudentCourseLink) => row.student_id);

      const cashRecordsResult = await supabase
        .from('cash_records')
        .select('id, amount_mmk, record_date, category, note, created_at')
        .eq('school_id', schoolId)
        .order('record_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (cashRecordsResult.error) {
        if (isCashRecordsSchemaMissing(cashRecordsResult.error.message)) {
          setIsCashRecordsSchemaReady(false);
          setCashOutRecords([]);
        } else {
          throw cashRecordsResult.error;
        }
      } else {
        const cashRows = (cashRecordsResult.data || []).map((row: any) => ({
          id: String(row.id),
          amount_mmk: Number(row.amount_mmk || 0),
          record_date: String(row.record_date || row.created_at || getTodayIso()),
          category: String(row.category || 'General'),
          note: row.note ? String(row.note) : null,
          created_at: String(row.created_at || new Date().toISOString()),
        }));

        setIsCashRecordsSchemaReady(true);
        setCashOutRecords(cashRows);
      }

      const activeStudentIds = new Set(studentRows.map(student => student.id));
      const deletedStudentRows = new Map<string, AppStudent>();
      (paymentsResult.data || []).forEach((row: any) => {
        const id = String(row.student_id || '');
        if (!id || activeStudentIds.has(id) || deletedStudentRows.has(id) || !row.student_name) return;
        deletedStudentRows.set(id, {
          id,
          name: `${String(row.student_name)} (deleted)`,
          email: row.student_email ? String(row.student_email) : '',
        });
      });

      setStudents(studentRows);
      setDeletedPaymentStudents(Array.from(deletedStudentRows.values()));
      setPayments(paymentRows);
      setClassesMap(nextClassesMap);
      setCoursesMap(nextCoursesMap);
      setCourseRows(nextCourseRows);
      setStudentCourseLinks(linkRows);
    } catch (loadError: any) {
      setError(loadError?.message || 'Failed to load payment records.');
      setStudents([]);
      setPayments([]);
      setCashOutRecords([]);
      setClassesMap(new Map());
      setCoursesMap(new Map());
      setCourseRows([]);
      setStudentCourseLinks([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [schoolId]);

  const isLate = (payment: StudentPayment) => {
    if (!payment.due_date) return false;
    if (payment.status === 'paid') return false;
    const due = toIsoDate(payment.due_date);
    if (!due) return false;
    return due < getTodayIso();
  };

  const filteredPayments = useMemo(
    () => payments.filter(payment => matchesStudentSearch(payment.student_id)),
    [payments, studentSearchQuery, studentMap]
  );

  const filteredPaidPayments = useMemo(
    () => filteredPayments.filter(payment => payment.status === 'paid'),
    [filteredPayments]
  );

  const totalCashIn = useMemo(
    () => payments
      .filter(payment => payment.status === 'paid')
      .reduce((sum, payment) => sum + payment.amount_mmk, 0),
    [payments]
  );

  const totalCashOut = useMemo(
    () => cashOutRecords.reduce((sum, record) => sum + record.amount_mmk, 0),
    [cashOutRecords]
  );

  const cashBalance = totalCashIn - totalCashOut;

  const cashLedgerEntries = useMemo(() => {
    const incomingEntries: CashLedgerEntry[] = payments
      .filter(payment => payment.status === 'paid')
      .map(payment => {
        const student = studentMap.get(payment.student_id);
        const academic = studentAcademicMap.get(payment.student_id);

        return {
          id: `payment-${payment.id}`,
          entry_type: 'in',
          amount_mmk: payment.amount_mmk,
          record_date: toIsoDate(payment.payment_date) || getTodayIso(),
          title: student?.name || payment.student_id,
          subtitle: academic
            ? `${academic.className} / ${academic.courseName}`
            : 'Student payment collection',
          note: payment.note,
          created_at: payment.created_at,
        };
      });

    const outgoingEntries: CashLedgerEntry[] = cashOutRecords.map(record => ({
      id: `cash-out-${record.id}`,
      entry_type: 'out',
      amount_mmk: record.amount_mmk,
      record_date: toIsoDate(record.record_date) || getTodayIso(),
      title: record.category,
      subtitle: 'Manual money out record',
      note: record.note,
      created_at: record.created_at,
    }));

    const query = cashSearchQuery.trim().toLowerCase();

    return [...incomingEntries, ...outgoingEntries]
      .filter(entry => {
        if (!query) return true;
        return [
          entry.title,
          entry.subtitle,
          entry.note || '',
          entry.record_date,
        ].some(value => String(value).toLowerCase().includes(query));
      })
      .sort((a, b) => {
        const dateCompare = b.record_date.localeCompare(a.record_date);
        if (dateCompare !== 0) return dateCompare;
        return b.created_at.localeCompare(a.created_at);
      });
  }, [payments, cashOutRecords, studentMap, studentAcademicMap, cashSearchQuery]);

  const studentFinanceRows = useMemo(() => {
    const map = new Map<string, {
      student: AppStudent;
      totalPaid: number;
      rawPending: number;
      rawOverdue: number;
      status: 'pending' | 'overdue' | 'clear';
    }>();

    students.forEach(student => {
      map.set(student.id, {
        student,
        totalPaid: 0,
        rawPending: 0,
        rawOverdue: 0,
        status: 'clear',
      });
    });

    payments.forEach(payment => {
      const student = studentMap.get(payment.student_id) || { id: payment.student_id, name: payment.student_id, email: '' };
      const current = map.get(payment.student_id) || {
        student,
        totalPaid: 0,
        rawPending: 0,
        rawOverdue: 0,
        status: 'clear' as const,
      };

      if (payment.status === 'paid') {
        current.totalPaid += payment.amount_mmk;
      } else if (payment.status === 'pending') {
        if (isLate(payment)) {
          current.rawOverdue += payment.amount_mmk;
        } else {
          current.rawPending += payment.amount_mmk;
        }
      } else {
        current.rawOverdue += payment.amount_mmk;
      }

      map.set(payment.student_id, current);
    });

    const rows = Array.from(map.values()).map(item => {
      // Apply paid amounts to overdue dues only. Keep active assigned dues visible in pending.
      const totalOverdue = Math.max(item.rawOverdue - item.totalPaid, 0);
      const totalPending = item.rawPending;

      const statusValue: 'pending' | 'overdue' | 'clear' = totalPending > 0
        ? 'pending'
        : totalOverdue > 0
          ? 'overdue'
          : 'clear';

      return {
        student: item.student,
        totalPaid: item.totalPaid,
        totalPending,
        totalOverdue,
        status: statusValue,
      };
    });

    return rows.sort((a, b) => {
      const order = { pending: 0, overdue: 1, clear: 2 } as const;
      return order[a.status] - order[b.status];
    });
  }, [payments, studentMap, students]);

  const filteredStudentFinanceRows = useMemo(
    () => studentFinanceRows.filter(row => matchesStudentSearch(row.student.id)),
    [studentFinanceRows, studentSearchQuery, studentMap]
  );

  const pendingStudentFinanceRows = useMemo(
    () => filteredStudentFinanceRows.filter(row => (row.totalPending + row.totalOverdue) > 0),
    [filteredStudentFinanceRows]
  );

  const toggleStudentSelection = (studentId: string) => {
    setSelectedStudentIds(prev => (
      prev.includes(studentId)
        ? prev.filter(id => id !== studentId)
        : [...prev, studentId]
    ));
  };

  const toggleSelectAllFilteredStudents = () => {
    if (areAllFilteredStudentsSelected) {
      setSelectedStudentIds(prev => prev.filter(id => !filteredStudentsForAssign.some(student => student.id === id)));
      return;
    }

    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      filteredStudentsForAssign.forEach(student => next.add(student.id));
      return Array.from(next);
    });
  };

  const assignPaymentsToSelectedStudents = async () => {
    setError(null);
    setStatus(null);

    if (selectedStudentIds.length === 0) {
      setError('Select at least one student.');
      return;
    }

    const amount = Number(assignAmountMmk);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Please enter a valid amount in MMK.');
      return;
    }

    if (!assignDueDate) {
      setError('Please set a deadline date.');
      return;
    }

    setIsSaving(true);
    try {
      const { schoolId } = await getCurrentTenantContext();
      const rows = withSchoolIdRows(selectedStudentIds.map(studentId => ({
        student_id: studentId,
        amount_mmk: Math.round(amount),
        payment_date: getTodayIso(),
        due_date: assignDueDate,
        status: 'pending' as PaymentStatus,
        note: assignNote.trim() || null,
      })), schoolId);

      const insertResult = await supabase.from('student_payments').insert(rows);
      if (insertResult.error) throw insertResult.error;

      setStatus(`Assigned pending dues to ${selectedStudentIds.length} student(s).`);
      setSelectedStudentIds([]);
      setAssignAmountMmk('');
      setAssignNote('');
      setAssignDueDate(getTodayIso());
      await loadData();
    } catch (assignError: any) {
      setError(assignError?.message || 'Failed to assign payments.');
    } finally {
      setIsSaving(false);
    }
  };

  const submitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setStatus(null);

    if (!formData.student_id) {
      setError('Please select a student.');
      return;
    }

    const amount = Number(formData.amount_mmk);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Please enter a valid amount in MMK.');
      return;
    }

    setIsSaving(true);
    try {
      const { schoolId } = await getCurrentTenantContext();
      const payload = withSchoolId({
        student_id: formData.student_id,
        amount_mmk: Math.round(amount),
        payment_date: formData.payment_date || getTodayIso(),
        due_date: null,
        status: formData.status,
        note: formData.note.trim() || null,
      }, schoolId);

      const insertResult = await supabase.from('student_payments').insert([{ ...payload, school_id: schoolId }]);
      if (insertResult.error) throw insertResult.error;

      setStatus('Payment saved.');
      setFormData({
        student_id: '',
        amount_mmk: '',
        payment_date: getTodayIso(),
        status: 'paid',
        note: '',
      });

      await loadData();
    } catch (saveError: any) {
      setError(saveError?.message || 'Failed to save payment.');
    } finally {
      setIsSaving(false);
    }
  };

  const markPaymentAsPaid = async (paymentId: string, customNote?: string) => {
    setError(null);
    setStatus(null);
    setIsSaving(true);
    try {
      const updateData: any = {
        status: 'paid',
        receipt_status: 'verified',
        payment_date: getTodayIso(),
        updated_at: new Date().toISOString()
      };
      if (customNote !== undefined) {
        updateData.note = customNote;
      }

      const { error: updateErr } = await supabase
        .from('student_payments')
        .update(updateData)
        .eq('id', paymentId);

      if (updateErr) throw updateErr;

      setStatus('Payment verified and marked as paid! Pending status removed for parent.');
      setVerifyingPaymentId(null);
      setVerificationNote('');
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'Failed to update payment status.');
    } finally {
      setIsSaving(false);
    }
  };

  const submitCashOutRecord = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setStatus(null);

    if (!isCashRecordsSchemaReady) {
      setError('Cash Records setup is missing. Run the cash records SQL setup before saving money out.');
      return;
    }

    const amount = Number(cashOutFormData.amount_mmk);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Please enter a valid money out amount in MMK.');
      return;
    }

    if (!cashOutFormData.category.trim()) {
      setError('Please add a category or reason for this money out record.');
      return;
    }

    setIsSaving(true);
    try {
      const tenantContext = await getCurrentTenantContext();
      const payload = withSchoolId({
        amount_mmk: Math.round(amount),
        record_date: cashOutFormData.record_date || getTodayIso(),
        category: cashOutFormData.category.trim(),
        note: cashOutFormData.note.trim() || null,
        created_by: tenantContext.userId,
      }, tenantContext.schoolId);

      const insertResult = await supabase.from('cash_records').insert([payload]);
      if (insertResult.error) {
        if (isCashRecordsSchemaMissing(insertResult.error.message)) {
          setIsCashRecordsSchemaReady(false);
          throw new Error('Cash Records setup is missing. Run the cash records SQL setup before saving money out.');
        }
        throw insertResult.error;
      }

      setStatus('Money out record saved.');
      setCashOutFormData({
        amount_mmk: '',
        record_date: getTodayIso(),
        category: '',
        note: '',
      });
      await loadData();
    } catch (saveError: any) {
      setError(saveError?.message || 'Failed to save money out record.');
    } finally {
      setIsSaving(false);
    }
  };

  const collectOutstandingPaymentsForStudent = async (studentId: string) => {
    setError(null);
    setStatus(null);

    const student = studentMap.get(studentId);
    if (!studentId) {
      setError('Student is missing.');
      return;
    }

    setCollectingStudentId(studentId);
    try {
      const tenantContext = await getCurrentTenantContext();
      const resolvedSchoolId = schoolId || tenantContext.schoolId;

      if (!resolvedSchoolId) {
        throw new Error('School context is missing.');
      }

      const updateResult = await supabase
        .from('student_payments')
        .update({
          status: 'paid' as PaymentStatus,
          payment_date: getTodayIso(),
        })
        .eq('school_id', resolvedSchoolId)
        .eq('student_id', studentId)
        .in('status', ['pending', 'overdue'])
        .select('id');

      if (updateResult.error) throw updateResult.error;

      const updatedCount = (updateResult.data || []).length;
      if (updatedCount === 0) {
        setError('No pending payments found for this student.');
        return;
      }

      setStatus(`Collected ${updatedCount} payment record(s) for ${student?.name || studentId}.`);
      await loadData();
    } catch (collectError: any) {
      setError(collectError?.message || 'Failed to collect payment.');
    } finally {
      setCollectingStudentId(null);
    }
  };

  const downloadPaymentStatementPdf = () => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const marginX = 40;
    let y = 44;
    const lineHeight = 16;
    const pageHeight = doc.internal.pageSize.height;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('Payment Statement', marginX, y);

    y += 20;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toLocaleString()}`, marginX, y);

    y += 20;
    doc.setFontSize(10);
    doc.text(`Paid Records: ${filteredPaidPayments.length}`, marginX, y);

    y += 24;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Student | Class/Course | Collected Date | Amount', marginX, y);

    y += 12;
    doc.setDrawColor(220);
    doc.line(marginX, y, 555, y);
    y += 12;

    doc.setFont('helvetica', 'normal');

    filteredPaidPayments.forEach((payment) => {
      const studentName = studentMap.get(payment.student_id)?.name || payment.student_id;
      const academic = getStudentAcademic(payment.student_id);
      const collected = toIsoDate(payment.payment_date) || '-';
      const amount = formatMMK(payment.amount_mmk);
      const rowText = `${studentName} | ${academic.className} / ${academic.courseName} | ${collected} | ${amount}`;
      const wrapped = doc.splitTextToSize(rowText, 515);

      if (y + (wrapped.length * lineHeight) > pageHeight - 36) {
        doc.addPage();
        y = 44;
      }

      doc.text(wrapped, marginX, y);
      y += wrapped.length * lineHeight + 6;
    });

    if (filteredPaidPayments.length === 0) {
      doc.text('No paid records found for current filters.', marginX, y);
    }

    doc.save(`payment-statement-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const downloadPaymentInvoicePdf = (payment: StudentPayment) => {
    const student = studentMap.get(payment.student_id);
    const academic = getStudentAcademic(payment.student_id);
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const invoiceNo = `INV-${String(payment.id).slice(0, 8).toUpperCase()}`;
    const collectedDate = toIsoDate(payment.payment_date) || '-';
    const dueDate = toIsoDate(payment.due_date) || '-';
    const description = payment.note?.trim() || `Student fee payment for ${academic.className} / ${academic.courseName}`;
    const amountInWords = amountToWords(payment.amount_mmk);
    const pageWidth = doc.internal.pageSize.getWidth();
    const left = 42;
    const right = pageWidth - 42;
    const amountColumnX = 415;
    const amountColumnRight = right;
    const amountColumnMid = 510;
    const tableTop = 126;
    const rowHeight = 25;
    const rowCount = 6;
    const tableBottom = tableTop + (rowHeight * (rowCount + 1));

    const drawCheckbox = (x: number, y: number, label: string, checked: boolean) => {
      doc.rect(x, y - 8, 10, 10);
      if (checked) {
        doc.setFont('helvetica', 'bold');
        doc.text('X', x + 2, y);
        doc.setFont('helvetica', 'normal');
      }
      doc.text(label, x + 16, y);
    };

    doc.setTextColor(20, 20, 20);
    doc.setDrawColor(40, 40, 40);
    doc.setLineWidth(0.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('STUDENT PAYMENT VOUCHER', pageWidth / 2, 34, { align: 'center' });
    doc.setFontSize(10);
    doc.text('Student Invoice Copy', pageWidth / 2, 48, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    drawCheckbox(90, 78, 'Payment Voucher', true);
    drawCheckbox(250, 78, 'Cash Voucher', false);
    drawCheckbox(90, 98, 'Petty Cash Voucher', false);
    drawCheckbox(250, 98, 'Cheque Voucher', false);

    doc.text('Voucher No:', 418, 78);
    doc.line(482, 82, right, 82);
    doc.text(invoiceNo, 486, 78);
    doc.text('Date:', 418, 98);
    doc.line(452, 102, right, 102);
    doc.text(collectedDate, 456, 98);

    doc.setFont('helvetica', 'bold');
    doc.text('PAY TO', 110, 126);
    doc.line(155, 129, right, 129);
    doc.setFont('helvetica', 'normal');
    doc.text(student?.name || payment.student_id, 160, 126);

    doc.line(left, tableTop, right, tableTop);
    doc.line(left, tableTop + rowHeight, right, tableTop + rowHeight);
    doc.line(amountColumnX, tableTop, amountColumnX, tableBottom);
    doc.line(amountColumnMid, tableTop, amountColumnMid, tableBottom);
    doc.line(right, tableTop, right, tableBottom);
    doc.line(left, tableBottom, right, tableBottom);

    for (let index = 1; index <= rowCount; index += 1) {
      const y = tableTop + (rowHeight * index);
      doc.line(left, y, right, y);
    }

    doc.setFont('helvetica', 'bold');
    doc.text('DESCRIPTION', 250, tableTop + 17, { align: 'center' });
    doc.text('AMOUNT', 462, tableTop + 17, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);

    const rows = [
      { label: description, amount: formatMMK(payment.amount_mmk) },
      { label: `Student ID: ${payment.student_id}`, amount: '' },
      { label: `Class: ${academic.className}`, amount: '' },
      { label: `Course: ${academic.courseName}`, amount: '' },
      { label: `Status: ${String(payment.status).toUpperCase()}`, amount: '' },
      { label: `Due Date: ${dueDate}`, amount: '' },
    ];

    rows.forEach((row, index) => {
      const y = tableTop + rowHeight + 17 + (index * rowHeight);
      const wrapped = doc.splitTextToSize(row.label, 300);
      doc.text(wrapped[0] || '', 52, y);
      if (row.amount) {
        doc.text(row.amount, amountColumnRight - 10, y, { align: 'right' });
      }
    });

    const accountRowTop = tableBottom + 16;
    const accountRowBottom = accountRowTop + 24;

    doc.line(left, accountRowTop, right, accountRowTop);
    doc.line(left, accountRowBottom, right, accountRowBottom);
    doc.line(290, accountRowTop, 290, accountRowBottom);
    doc.line(430, accountRowTop, 430, accountRowBottom);
    doc.line(510, accountRowTop, 510, accountRowBottom);
    doc.line(right, accountRowTop, right, accountRowBottom);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('A/c', 52, accountRowTop + 15);
    doc.text('Cash/Cheque', 300, accountRowTop + 15);
    doc.text('MMK', 440, accountRowTop + 15);
    doc.setFont('helvetica', 'normal');
    doc.text(formatMMK(payment.amount_mmk), amountColumnRight - 10, accountRowTop + 15, { align: 'right' });

    const sumLabelY = accountRowBottom + 26;
    doc.setFont('helvetica', 'bold');
    doc.text('The Sum of Kyats', 52, sumLabelY);
    doc.setFont('helvetica', 'normal');
    doc.line(148, sumLabelY + 2, right, sumLabelY + 2);
    const amountWordsLines = doc.splitTextToSize(amountInWords, right - 156);
    doc.text(amountWordsLines, 154, sumLabelY - 3);

    const metaY = sumLabelY + 34;
    doc.text(`Collected Date: ${collectedDate}`, 52, metaY);
    doc.text(`Email: ${student?.email || '-'}`, 260, metaY);

    const footerY = 770;
    doc.text('Payment Approved by:', 52, footerY);
    doc.line(148, footerY + 2, 280, footerY + 2);
    doc.text('Received by:', 392, footerY);
    doc.line(456, footerY + 2, right, footerY + 2);

    doc.save(`${invoiceNo}-${collectedDate}.pdf`);
  };

  const pageMeta = {
    payment: {
      title: 'Payment Collection Desk',
      subtitle: 'Record payments collected from students in MMK.',
    },
    'payment-assign': {
      title: 'Assign Student Dues',
      subtitle: 'Assign pending amount students must pay by deadline.',
    },
    'payment-history': {
      title: 'Payment History',
      subtitle: 'Track all recorded student payments.',
    },
    'student-finance-status': {
      title: 'Student Finance Status',
      subtitle: 'Pending and overdue visibility by student.',
    },
    'cash-records': {
      title: 'Cash Records',
      subtitle: 'See money in from student payments and log manual money out.',
    },
    'payment-qr': {
      title: 'School Payment QR Management',
      subtitle: 'Upload and lock your official school payment QR code for parent checkout.',
    },
  } as const;

  return (
    <div className="space-y-8 pb-20 animate-in fade-in duration-700">
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-brand-700 rounded-[40px] p-6 sm:p-8 lg:p-10 text-white shadow-premium">
        <p className="text-[10px] sm:text-xs font-black uppercase tracking-[0.2em] text-brand-200">Finance Control</p>
        <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tighter mt-2">{pageMeta[view].title}</h2>
        <p className="text-slate-200 mt-3 text-sm sm:text-base">{pageMeta[view].subtitle}</p>
      </div>

      {(error || status) && (
        <div className="space-y-2">
          {error && <p className="text-sm font-semibold text-rose-600 bg-rose-50 rounded-2xl px-4 py-3">{error}</p>}
          {status && <p className="text-sm font-semibold text-brand-700 bg-brand-50 rounded-2xl px-4 py-3">{status}</p>}
        </div>
      )}

      {(view === 'payment-history' || view === 'student-finance-status' || view === 'payment' || view === 'payment-assign') && (
        <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[28px] p-4 sm:p-5 shadow-premium">
          <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Search Student</label>
          <input
            value={studentSearchQuery}
            onChange={(event) => setStudentSearchQuery(event.target.value)}
            placeholder="Search by student name or email"
            className="mt-2 w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
          />
        </div>
      )}

      {view === 'cash-records' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[28px] p-4 sm:p-5 shadow-premium">
          <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Search Cash Records</label>
          <input
            value={cashSearchQuery}
            onChange={(event) => setCashSearchQuery(event.target.value)}
            placeholder="Search by student, category, date, or note"
            className="mt-2 w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
          />
        </div>
      )}

      {isLoading ? (
        <div className="rounded-[32px] border border-slate-200 bg-white dark:bg-slate-900 px-6 py-8 text-sm font-semibold text-slate-500">
          Loading finance data...
        </div>
      ) : (
        <>
          {view === 'payment' && (
            <form onSubmit={submitPayment} className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 lg:p-8 shadow-premium space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Student</label>
                  <select
                    value={formData.student_id}
                    onChange={(event) => setFormData(prev => ({ ...prev, student_id: event.target.value }))}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  >
                    <option value="">Select student</option>
                    {students.map(student => {
                      const academic = getStudentAcademic(student.id);
                      return (
                        <option key={student.id} value={student.id}>{student.name} ({academic.className} / {academic.courseName})</option>
                      );
                    })}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Amount Received (MMK)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={formData.amount_mmk}
                    onChange={(event) => setFormData(prev => ({ ...prev, amount_mmk: event.target.value }))}
                    placeholder="e.g. 150000 collected"
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Date Collected</label>
                  <input
                    type="date"
                    value={formData.payment_date}
                    onChange={(event) => setFormData(prev => ({ ...prev, payment_date: event.target.value }))}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Status</label>
                  <select
                    value={formData.status}
                    onChange={(event) => setFormData(prev => ({ ...prev, status: event.target.value as PaymentStatus }))}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  >
                    <option value="paid">Paid</option>
                    <option value="pending">Pending</option>
                    <option value="overdue">Overdue</option>
                  </select>
                </div>

                <div className="space-y-2 md:col-span-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Note (Optional)</label>
                  <input
                    value={formData.note}
                    onChange={(event) => setFormData(prev => ({ ...prev, note: event.target.value }))}
                    placeholder="Installment, scholarship, etc."
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black uppercase tracking-widest disabled:opacity-60"
                >
                  {isSaving ? 'Saving...' : 'Save Collected Payment'}
                </button>
              </div>
            </form>
          )}

          {view === 'payment-assign' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 lg:p-8 shadow-premium space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Amount Student Must Pay (MMK)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={assignAmountMmk}
                    onChange={(event) => setAssignAmountMmk(event.target.value)}
                    placeholder="e.g. 150000 due"
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Payment Deadline</label>
                  <input
                    type="date"
                    value={assignDueDate}
                    onChange={(event) => setAssignDueDate(event.target.value)}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Note (Optional)</label>
                  <input
                    value={assignNote}
                    onChange={(event) => setAssignNote(event.target.value)}
                    placeholder="Monthly fee, lab fee, etc."
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Filter By Class</label>
                  <select
                    value={assignClassFilter}
                    onChange={(event) => setAssignClassFilter(event.target.value)}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  >
                    <option value="">All Classes</option>
                    {assignClassOptions.map(item => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Filter By Course</label>
                  <select
                    value={assignCourseFilter}
                    onChange={(event) => setAssignCourseFilter(event.target.value)}
                    disabled={!assignClassFilter}
                    className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                  >
                    <option value="">{assignClassFilter ? 'All Courses' : 'Select class first'}</option>
                    {assignCourseOptions.map(item => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={areAllFilteredStudentsSelected}
                    onChange={toggleSelectAllFilteredStudents}
                    className="w-4 h-4 rounded border-slate-300"
                  />
                  Select All
                </label>
                <p className="text-xs font-black uppercase tracking-widest text-slate-500">
                  {selectedStudentIds.length} Selected
                </p>
              </div>

              <div className="max-h-[380px] overflow-y-auto space-y-2 pr-1">
                {filteredStudentsForAssign.length === 0 ? (
                  <p className="text-sm font-semibold text-slate-500">No students match your search.</p>
                ) : (
                  filteredStudentsForAssign.map(student => {
                    const academic = getStudentAcademic(student.id);
                    const isSelected = selectedStudentIds.includes(student.id);
                    return (
                      <label key={student.id} className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 cursor-pointer transition-all ${isSelected ? 'border-brand-400 bg-brand-50' : 'border-slate-200 dark:border-slate-700'}`}>
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleStudentSelection(student.id)}
                            className="w-4 h-4 rounded border-slate-300"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-black text-slate-900 dark:text-white truncate">{student.name}</p>
                            <p className="text-[11px] text-slate-500 truncate">{student.email || 'No email'}</p>
                          </div>
                        </div>
                        <div className="hidden sm:flex flex-wrap gap-2 justify-end">
                          <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-black">{academic.className}</span>
                          <span className="px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 text-[11px] font-black">{academic.courseName}</span>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void assignPaymentsToSelectedStudents()}
                  disabled={isSaving}
                  className="px-5 py-3 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-black uppercase tracking-widest disabled:opacity-60"
                >
                  {isSaving ? 'Assigning...' : 'Assign Pending Dues'}
                </button>
              </div>
            </div>
          )}

          {(view === 'payment-history' || view === 'payment') && (
            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 lg:p-8 shadow-premium space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xl font-black tracking-tight">Payment Verification & History</h3>
                <button
                  type="button"
                  onClick={downloadPaymentStatementPdf}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-widest"
                >
                  Download Payment Statement
                </button>
              </div>

              {/* Sub Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <button
                  type="button"
                  onClick={() => setHistoryTab('pending')}
                  className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${
                    historyTab === 'pending'
                      ? 'bg-amber-500 text-white shadow-md'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Pending & Verification Queue ({filteredPayments.filter(p => p.status !== 'paid').length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryTab('paid')}
                  className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${
                    historyTab === 'paid'
                      ? 'bg-emerald-600 text-white shadow-md'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Verified Paid History ({filteredPaidPayments.length})
                </button>
              </div>

              {historyTab === 'pending' ? (
                <div className="space-y-4">
                  {filteredPayments.filter(p => p.status !== 'paid').length === 0 ? (
                    <div className="text-center py-12 bg-slate-50 dark:bg-slate-950 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
                      <p className="text-sm font-black text-slate-400 uppercase tracking-widest">No pending payments or verification requests</p>
                      <p className="text-xs text-slate-400 mt-1">All student accounts are clear.</p>
                    </div>
                  ) : (
                    filteredPayments.filter(p => p.status !== 'paid').map(payment => (
                      <div key={payment.id} className="rounded-3xl border border-amber-200/60 dark:border-slate-800 bg-amber-50/10 dark:bg-slate-900 p-5 flex flex-col gap-4 shadow-sm hover:border-amber-400 transition-all">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div className="space-y-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-base font-black text-slate-900 dark:text-white">{studentMap.get(payment.student_id)?.name || payment.student_id}</p>
                              <span className="px-2.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-black uppercase tracking-widest">
                                {payment.status}
                              </span>
                              {payment.receipt_url ? (
                                <span className="px-2.5 py-0.5 rounded-md bg-cyan-100 text-cyan-800 text-[10px] font-black uppercase tracking-widest flex items-center gap-1">
                                  📄 Receipt Uploaded
                                </span>
                              ) : (
                                <span className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-widest">
                                  Awaiting Receipt
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                              {payment.note || 'Tuition / Academic Dues'} | Deadline: <span className="font-bold text-rose-600">{toIsoDate(payment.due_date) || 'No deadline'}</span>
                            </p>
                            <div className="flex flex-wrap gap-2 pt-1">
                              <span className="px-3 py-1 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-black">
                                Class: {getStudentAcademic(payment.student_id).className}
                              </span>
                              <span className="px-3 py-1 rounded-xl bg-cyan-50 text-cyan-700 text-xs font-black">
                                Course: {getStudentAcademic(payment.student_id).courseName}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 shrink-0 pt-3 lg:pt-0 border-t border-slate-100 dark:border-slate-800 lg:border-t-0">
                            <div className="text-left sm:text-right">
                              <p className="text-xs text-slate-400 font-bold uppercase tracking-wider">Amount Due</p>
                              <p className="text-xl font-black text-emerald-600">{formatMMK(payment.amount_mmk)}</p>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                              {payment.receipt_url && (
                                <button
                                  type="button"
                                  onClick={() => setViewingReceiptUrl(payment.receipt_url || null)}
                                  className="flex-1 sm:flex-none px-4 py-2.5 rounded-2xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-black uppercase tracking-widest shadow-md transition-all flex items-center justify-center gap-2"
                                >
                                  👁️ View Receipt
                                </button>
                              )}

                              {verifyingPaymentId !== payment.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVerifyingPaymentId(payment.id);
                                    setVerificationNote(payment.note || '');
                                  }}
                                  disabled={isSaving}
                                  className="flex-1 sm:flex-none px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-widest shadow-md transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
                                >
                                  ✓ Verify & Mark Paid
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVerifyingPaymentId(null);
                                    setVerificationNote('');
                                  }}
                                  disabled={isSaving}
                                  className="flex-1 sm:flex-none px-5 py-2.5 rounded-2xl bg-slate-500 hover:bg-slate-600 text-white text-xs font-black uppercase tracking-widest shadow-md transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
                                >
                                  ✕ Cancel
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {verifyingPaymentId === payment.id && (
                          <div className="mt-2 pt-4 border-t border-dashed border-amber-200 dark:border-slate-800 space-y-3 animate-fadeIn">
                            <div className="bg-amber-500/10 dark:bg-amber-500/5 rounded-2xl p-4 border border-amber-200/50 dark:border-amber-900/30 space-y-3">
                              <p className="text-xs font-black text-amber-800 dark:text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                                ⚠️ Are you sure this payment is paid?
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 font-semibold leading-relaxed">
                                Please confirm you have verified the transaction receipt or bank record. You can optionally add or edit the payment notes below before marking it as paid.
                              </p>
                              
                              <div className="space-y-1">
                                <label className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                  Payment Note / Verification Note
                                </label>
                                <input
                                  type="text"
                                  value={verificationNote}
                                  onChange={(e) => setVerificationNote(e.target.value)}
                                  placeholder="e.g., KBZPay Ref: 123456, confirmed by finance"
                                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 text-xs focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all font-semibold outline-none"
                                />
                              </div>

                              <div className="flex items-center justify-end gap-2 pt-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVerifyingPaymentId(null);
                                    setVerificationNote('');
                                  }}
                                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold transition-all"
                                >
                                  No, Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void markPaymentAsPaid(payment.id, verificationNote)}
                                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider shadow-md transition-all active:scale-95 disabled:opacity-60 flex items-center gap-1.5"
                                >
                                  {isSaving ? 'Processing...' : '✓ Yes, Verify & Mark Paid'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredPaidPayments.length === 0 ? (
                    <p className="text-sm font-semibold text-slate-500">No paid records found.</p>
                  ) : (
                    filteredPaidPayments.map(payment => (
                      <div key={payment.id} className="rounded-2xl border border-slate-200 dark:border-slate-700 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-black text-slate-900 dark:text-white">{studentMap.get(payment.student_id)?.name || payment.student_id}</p>
                            {payment.receipt_url && (
                              <span className="px-2 py-0.5 rounded-md bg-cyan-100 text-cyan-800 text-[9px] font-black uppercase tracking-widest">
                                Receipt Verified
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            Collected: {toIsoDate(payment.payment_date) || '-'} | {payment.note || 'Paid'}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <span className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-black tracking-wide">
                              Class: {getStudentAcademic(payment.student_id).className}
                            </span>
                            <span className="px-3 py-1.5 rounded-xl bg-cyan-50 text-cyan-700 text-xs font-black tracking-wide">
                              Course: {getStudentAcademic(payment.student_id).courseName}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap justify-end">
                          {payment.receipt_url && (
                            <button
                              type="button"
                              onClick={() => setViewingReceiptUrl(payment.receipt_url || null)}
                              className="px-3 py-1.5 rounded-lg bg-cyan-600 text-white text-[10px] font-black uppercase tracking-widest"
                            >
                              View Receipt
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => downloadPaymentInvoicePdf(payment)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[10px] font-black uppercase tracking-widest"
                          >
                            Download Invoice
                          </button>
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-[10px] font-black uppercase tracking-widest text-emerald-800">Paid</span>
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-[10px] font-black uppercase tracking-widest text-emerald-700">{formatMMK(payment.amount_mmk)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {view === 'student-finance-status' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 lg:p-8 shadow-premium space-y-4">
              <h3 className="text-xl font-black tracking-tight">Student Finance Status</h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setFinanceStatusTab('all')}
                  className={`px-3 py-2 rounded-xl text-xs font-black uppercase tracking-widest ${financeStatusTab === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
                >
                  All Students ({filteredStudentFinanceRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFinanceStatusTab('pending')}
                  className={`px-3 py-2 rounded-xl text-xs font-black uppercase tracking-widest ${financeStatusTab === 'pending' ? 'bg-amber-600 text-white' : 'bg-amber-50 text-amber-700'}`}
                >
                  Pending Payments ({pendingStudentFinanceRows.length})
                </button>
              </div>

              {(financeStatusTab === 'all' ? filteredStudentFinanceRows : pendingStudentFinanceRows).length === 0 ? (
                <p className="text-sm font-semibold text-slate-500">No students found.</p>
              ) : (
                <div className="space-y-3">
                  {(financeStatusTab === 'all' ? filteredStudentFinanceRows : pendingStudentFinanceRows).map(row => (
                    <div key={row.student.id} className="rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                        <div className="space-y-2">
                        <p className="text-sm font-black text-slate-900 dark:text-white">{row.student.name}</p>
                        <div className="flex flex-wrap gap-2">
                          <span className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-black tracking-wide">
                            Class: {getStudentAcademic(row.student.id).className}
                          </span>
                          <span className="px-3 py-1.5 rounded-xl bg-cyan-50 text-cyan-700 text-xs font-black tracking-wide">
                            Course: {getStudentAcademic(row.student.id).courseName}
                          </span>
                        </div>
                        </div>
                        <span
                          className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest w-fit ${
                            row.status === 'overdue'
                              ? 'bg-rose-50 text-rose-700'
                              : row.status === 'pending'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-brand-50 text-brand-700'
                          }`}
                        >
                          {row.status === 'overdue' ? 'Overdue' : row.status === 'pending' ? 'Pending' : 'Clear'}
                        </span>
                      </div>

                      {(row.totalPending + row.totalOverdue) > 0 && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => void collectOutstandingPaymentsForStudent(row.student.id)}
                            disabled={isSaving || collectingStudentId === row.student.id}
                            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-60"
                          >
                            {collectingStudentId === row.student.id ? 'Collecting...' : 'Collect Payment'}
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-xl border border-brand-200 bg-brand-50 p-3">
                          <p className="text-[10px] font-black uppercase tracking-widest text-brand-700">Paid</p>
                          <p className="text-sm font-black text-brand-700 mt-1">{formatMMK(row.totalPaid)}</p>
                        </div>
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                          <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Pending</p>
                          <p className="text-sm font-black text-amber-700 mt-1">{formatMMK(row.totalPending)}</p>
                        </div>
                        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                          <p className="text-[10px] font-black uppercase tracking-widest text-rose-700">Overdue</p>
                          <p className="text-sm font-black text-rose-700 mt-1">{formatMMK(row.totalOverdue)}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === 'cash-records' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-[28px] border border-brand-200 bg-brand-50 p-5">
                  <p className="text-[11px] font-black uppercase tracking-widest text-brand-700">Money In</p>
                  <p className="mt-3 text-2xl font-black text-brand-700">{formatMMK(totalCashIn)}</p>
                  <p className="mt-2 text-xs font-semibold text-brand-700/80">{payments.filter(payment => payment.status === 'paid').length} paid student record(s)</p>
                </div>
                <div className="rounded-[28px] border border-rose-200 bg-rose-50 p-5">
                  <p className="text-[11px] font-black uppercase tracking-widest text-rose-700">Money Out</p>
                  <p className="mt-3 text-2xl font-black text-rose-700">{formatMMK(totalCashOut)}</p>
                  <p className="mt-2 text-xs font-semibold text-rose-700/80">{cashOutRecords.length} manual expense record(s)</p>
                </div>
                <div className="rounded-[28px] border border-slate-200 bg-slate-900 p-5 text-white">
                  <p className="text-[11px] font-black uppercase tracking-widest text-slate-300">Current Cash Balance</p>
                  <p className="mt-3 text-2xl font-black">{formatMMK(cashBalance)}</p>
                  <p className="mt-2 text-xs font-semibold text-slate-300">Money in minus money out</p>
                </div>
              </div>

              {!isCashRecordsSchemaReady && (
                <div className="rounded-[28px] border border-amber-200 bg-amber-50 px-5 py-4 text-sm font-semibold text-amber-800">
                  Cash Records setup is not ready yet. Money in from student payments is still shown, but you need to run the cash records SQL setup before staff can save money out entries.
                </div>
              )}

              <div className="grid grid-cols-1 xl:grid-cols-[360px,minmax(0,1fr)] gap-5">
                <form onSubmit={submitCashOutRecord} className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 shadow-premium space-y-5 max-h-[70vh] xl:max-h-[80vh] overflow-y-auto no-scrollbar">
                  <div className="space-y-2">
                    <p className="text-[11px] font-black uppercase tracking-widest text-rose-500">Money Out Only</p>
                    <h3 className="text-2xl font-black tracking-tight">Add Cash Out Record</h3>
                    <p className="text-sm text-slate-500">
                      Money in is created automatically from saved student payments. This form is only for money going out.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Amount Out (MMK)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={cashOutFormData.amount_mmk}
                      onChange={(event) => setCashOutFormData(prev => ({ ...prev, amount_mmk: event.target.value }))}
                      placeholder="e.g. 50000"
                      disabled={!isCashRecordsSchemaReady}
                      className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Date</label>
                    <input
                      type="date"
                      value={cashOutFormData.record_date}
                      onChange={(event) => setCashOutFormData(prev => ({ ...prev, record_date: event.target.value }))}
                      disabled={!isCashRecordsSchemaReady}
                      className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Category / Reason</label>
                    <input
                      value={cashOutFormData.category}
                      onChange={(event) => setCashOutFormData(prev => ({ ...prev, category: event.target.value }))}
                      placeholder="Transport, supplies, salary advance..."
                      disabled={!isCashRecordsSchemaReady}
                      className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Note (Optional)</label>
                    <textarea
                      value={cashOutFormData.note}
                      onChange={(event) => setCashOutFormData(prev => ({ ...prev, note: event.target.value }))}
                      placeholder="Why the money went out"
                      rows={4}
                      disabled={!isCashRecordsSchemaReady}
                      className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold resize-none disabled:opacity-60"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving || !isCashRecordsSchemaReady}
                    className="w-full px-5 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-black uppercase tracking-widest disabled:opacity-60"
                  >
                    {isSaving ? 'Saving...' : 'Save Money Out'}
                  </button>
                </form>

                <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-5 sm:p-6 shadow-premium space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-2xl font-black tracking-tight">Cash Flow Timeline</h3>
                      <p className="text-sm text-slate-500">Incoming cash is automatic from paid student payments. Outgoing cash comes from manual records.</p>
                    </div>
                    <span className="px-3 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs font-black uppercase tracking-widest">
                      {cashLedgerEntries.length} Visible Record(s)
                    </span>
                  </div>

                  {cashLedgerEntries.length === 0 ? (
                    <p className="text-sm font-semibold text-slate-500">No cash records found.</p>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
                          {cashLedgerEntries.map(entry => (
                            <div key={entry.id} className="rounded-2xl border border-slate-200 dark:border-slate-700 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                          <div className="space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest ${
                                entry.entry_type === 'in'
                                  ? 'bg-brand-50 text-brand-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}>
                                {entry.entry_type === 'in' ? 'Money In' : 'Money Out'}
                              </span>
                              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-black uppercase tracking-widest text-slate-500">
                                {entry.record_date}
                              </span>
                            </div>
                            <p className="text-sm font-black text-slate-900 dark:text-white truncate">{entry.title}</p>
                            <p className="text-xs font-semibold text-slate-500">{entry.subtitle}</p>
                            {entry.note && <p className="text-xs text-slate-500">{entry.note}</p>}
                          </div>
                          <div className={`text-lg font-black ${entry.entry_type === 'in' ? 'text-brand-700' : 'text-rose-700'}`}>
                            {entry.entry_type === 'in' ? '+' : '-'}{formatMMK(entry.amount_mmk)}
                          </div>
                        </div>
                      ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {view === 'payment-qr' && (
            <div className="space-y-6">
              {qrRecord && qrRecord.is_locked ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-6 sm:p-8 lg:p-10 shadow-premium space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-6">
                    <div>
                      <span className="px-3.5 py-1.5 rounded-full bg-rose-100 text-rose-700 text-xs font-black uppercase tracking-widest inline-flex items-center gap-1.5">
                        🔒 Official School Payment QR Locked (1-Time Setup Completed)
                      </span>
                      <h3 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white mt-3">
                        Active School Payment QR
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        Locked into database. Displays live on Parent Portal Checkout.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                    <div className="flex flex-col items-center justify-center p-6 bg-slate-50 dark:bg-slate-950 rounded-[32px] border border-slate-200 dark:border-slate-800 space-y-4">
                      <div className="w-64 h-64 bg-white p-4 rounded-3xl shadow-xl flex items-center justify-center border border-slate-100 overflow-hidden">
                        <img
                          src={qrImageSrc || undefined}
                          alt="School Payment QR Code"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                        Official Payment QR Code
                      </p>
                    </div>

                    <div className="space-y-4">
                      <div className="p-4 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-100 dark:border-slate-800">
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Payment Provider / Bank</p>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{qrRecord.bank_name || 'Official School QR'}</p>
                      </div>

                      <div className="p-4 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-100 dark:border-slate-800">
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Account Name</p>
                        <p className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{qrRecord.account_name || 'School Account'}</p>
                      </div>

                      <div className="p-4 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-100 dark:border-slate-800">
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Account / Phone Number</p>
                        <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{qrRecord.account_number || 'N/A'}</p>
                      </div>

                      {qrRecord.note && (
                        <div className="p-4 bg-amber-50 dark:bg-amber-950/30 rounded-2xl border border-amber-200 dark:border-amber-900">
                          <p className="text-[10px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest">Instructions for Parents</p>
                          <p className="text-xs font-bold text-amber-800 dark:text-amber-300 mt-1">{qrRecord.note}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-5 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-3xl text-rose-800 dark:text-rose-300 space-y-2">
                    <p className="text-xs font-black uppercase tracking-widest flex items-center gap-2">
                      ⚠️ Security Protection Active
                    </p>
                    <p className="text-xs font-medium leading-relaxed">
                      To prevent unauthorized tampering, this Payment QR Code is locked after initial setup. It cannot be overwritten or edited from the Web Dashboard. If you need to replace or reset this QR Code, a database administrator must clear or unlock it directly in your <strong>Supabase SQL database</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleUploadSchoolQr} className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[36px] p-6 sm:p-8 lg:p-10 shadow-premium space-y-6">
                  <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                    <span className="px-3.5 py-1.5 rounded-full bg-amber-100 text-amber-800 text-xs font-black uppercase tracking-widest inline-flex items-center gap-1.5">
                      ⚠️ ONE-TIME UPLOAD ATTEMPT
                    </span>
                    <h3 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white mt-3">
                      Upload Official School Payment QR
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Upload your official school payment QR code (KBZPay, CB Pay, WavePay, AYA Pay, etc.). Note: Once saved, this QR code will be permanently locked and can only be reversed directly inside Supabase SQL database.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Payment Provider / Bank Name</label>
                      <input
                        type="text"
                        value={qrBankName}
                        onChange={e => setQrBankName(e.target.value)}
                        placeholder="e.g. KBZPay / WavePay / CB Pay"
                        required
                        className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Account Holder Name</label>
                      <input
                        type="text"
                        value={qrAccountName}
                        onChange={e => setQrAccountName(e.target.value)}
                        placeholder="e.g. International Excellence Management"
                        required
                        className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Account / Phone Number</label>
                      <input
                        type="text"
                        value={qrAccountNumber}
                        onChange={e => setQrAccountNumber(e.target.value)}
                        placeholder="e.g. 09-123456789"
                        required
                        className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Official Payment QR Code Image</label>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={e => e.target.files?.[0] && setQrFile(e.target.files[0])}
                        required
                        className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-2.5 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-black uppercase tracking-widest text-slate-400">Transfer Note / Instructions for Parents</label>
                    <textarea
                      value={qrNote}
                      onChange={e => setQrNote(e.target.value)}
                      placeholder="e.g. Please include Student Name & ID in transfer note when scanning."
                      rows={3}
                      className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm font-semibold"
                    />
                  </div>

                  <div className="pt-4 flex justify-end">
                    <button
                      type="submit"
                      disabled={isUploadingQr || !qrFile}
                      className="px-8 py-4 rounded-2xl bg-brand-600 hover:bg-brand-700 text-white font-black text-xs uppercase tracking-widest shadow-xl disabled:opacity-50 transition-all active:scale-95"
                    >
                      {isUploadingQr ? 'Saving & Locking...' : '🔒 Save & Lock Official School Payment QR'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </>
      )}
      {viewingReceiptUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-[32px] max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto relative border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">Payment Receipt Proof</h3>
                <p className="text-xs text-slate-500 font-semibold mt-0.5">Uploaded by Parent for Verification</p>
              </div>
              <button
                type="button"
                onClick={() => setViewingReceiptUrl(null)}
                className="p-2 rounded-2xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 transition-all font-black text-sm"
              >
                ✕
              </button>
            </div>
            
            <div className="rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2 min-h-[300px]">
              <img
                src={viewingReceiptSrc || undefined}
                alt="Payment Receipt"
                className="max-h-[60vh] object-contain rounded-xl shadow-md"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <a
                href={viewingReceiptSrc || undefined}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-black text-cyan-600 hover:underline uppercase tracking-widest"
              >
                Open Original Image ↗
              </a>
              <button
                type="button"
                onClick={() => setViewingReceiptUrl(null)}
                className="px-6 py-2.5 bg-slate-900 text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-slate-800"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PaymentFinanceHub;
