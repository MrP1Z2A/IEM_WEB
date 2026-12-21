
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { supabase } from '../src/supabaseClient';
import { Contact, Message, User, MessageGroup, GroupMember, UserRole } from '../types';
import { buildParentMessagingUsers, isParentMessagingId } from '../../shared/messaging/parentMessaging';
import ClassGroupSuggestions from '../../shared/messaging/ClassGroupSuggestions';
import { fetchStudentDirectory } from '../../shared/directory/studentDirectory';

interface MessagingProps {
  currentUser: User;
  schoolId: string;
}

type ActiveChat =
  | { kind: 'dm'; contact: Contact }
  | { kind: 'group'; group: MessageGroup }
  | { kind: 'system' };

const Messaging: React.FC<MessagingProps> = ({ currentUser, schoolId }) => {
  // ── Contacts & Groups ──────────────────────────────────────
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<MessageGroup[]>([]);
  const [activeChat, setActiveChat] = useState<ActiveChat | null>(null);

  // ── Messages ───────────────────────────────────────────────
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null);

  // ── Loading ────────────────────────────────────────────────
  const [isLoadingContacts, setIsLoadingContacts] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);

  // ── Sidebar UI ─────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    teacher: true,
    student: true,
    student_service: true,
    parent: true,
  });
  const [isGroupsCollapsed, setIsGroupsCollapsed] = useState(true);

  // ── Create Group Modal ─────────────────────────────────────
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(new Set());
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(null);

  // ── Add Member Modal ───────────────────────────────────────
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [addingMemberId, setAddingMemberId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  // ── Initial Fetch ──────────────────────────────────────────
  useEffect(() => {
    void fetchContacts();
    void fetchGroups();
  }, [schoolId]);

  // ── Realtime Messaging listener ────────────────────────────
  useEffect(() => {
    if (!supabase || !schoolId || !currentUser.id) return;

    const channel = supabase
      .channel(`lms-messaging-realtime:${schoolId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `school_id=eq.${schoolId}` }, (payload) => {
        if (payload.eventType === 'INSERT') {
          const message = payload.new as Message;
          
          if (activeChat) {
            const isMatchingDM = activeChat.kind === 'dm' && (
              (message.sender_id === activeChat.contact.id && message.receiver_id === currentUser.id) ||
              (message.sender_id === currentUser.id && message.receiver_id === activeChat.contact.id)
            );
            const isMatchingGroup = activeChat.kind === 'group' && message.group_id === activeChat.group.id;
            
            if (isMatchingDM || isMatchingGroup) {
              setMessages((previous) => previous.some((entry) => entry.id === message.id) ? previous : [...previous, message]);
              if (isMatchingDM && message.receiver_id === currentUser.id) {
                void markAsRead(message.id);
              }
            }
          }
          
          void fetchContacts();
          void fetchGroups();
        }

        if (payload.eventType === 'UPDATE') {
          const message = payload.new as Message;
          
          if (activeChat) {
            const isMatchingDM = activeChat.kind === 'dm' && (
              (message.sender_id === activeChat.contact.id && message.receiver_id === currentUser.id) ||
              (message.sender_id === currentUser.id && message.receiver_id === activeChat.contact.id)
            );
            const isMatchingGroup = activeChat.kind === 'group' && message.group_id === activeChat.group.id;
            
            if (isMatchingDM || isMatchingGroup) {
              setMessages((previous) => previous.map((entry) => entry.id === message.id ? message : entry));
            }
          }
          
          void fetchContacts();
          void fetchGroups();
        }

        if (payload.eventType === 'DELETE') {
          const deletedId = String((payload.old as any)?.id || '');
          setMessages((previous) => previous.filter((entry) => entry.id !== deletedId));
          void fetchContacts();
          void fetchGroups();
        }
      })
      .subscribe();

    return () => {
      if (supabase) supabase.removeChannel(channel);
    };
  }, [schoolId, currentUser.id, activeChat]);

  // ── Auto-scroll ────────────────────────────────────────────
  useEffect(() => { scrollToBottom(); }, [messages.length]);

  const scrollToBottom = () => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });

  // ── Fetch Contacts ─────────────────────────────────────────
  const fetchContacts = async () => {
    if (!supabase) return;
    setIsLoadingContacts(true);
    try {
      // Students only get the safe student list (names, emails, pictures).
      const loadStudents = async (): Promise<{ data: any[] | null }> => {
        if (currentUser.role === UserRole.STUDENT) {
          const directory = await fetchStudentDirectory();
          if (directory) return { data: directory.filter((s) => s.id !== currentUser.id) };
        }
        return supabase
          .from('students')
          .select('id, name, email, avatar, studentschool_id, parent_name, parent_email, secondary_parent_name, secondary_parent_email')
          .eq('school_id', schoolId)
          .neq('id', currentUser.id);
      };

      const [{ data: teachers }, { data: students }, { data: services }] = await Promise.all([
        supabase.from('teachers').select('id, name, email, avatar, teacherschool_id, staffschool_id').eq('school_id', schoolId),
        loadStudents(),
        supabase.from('student_services').select('id, name, email, avatar, staffschool_id').eq('school_id', schoolId),
      ]);

      const allContacts: Contact[] = [
        ...(teachers?.map(t => ({ ...t, auth_user_id: t.id, role: 'teacher' as const })) || []),
        ...(students?.map(s => ({ ...s, auth_user_id: s.id, role: 'student' as const })) || []),
        ...(services?.map(sv => ({ ...sv, auth_user_id: sv.id, role: 'student_service' as const })) || []),
      ].filter(c => c.id !== currentUser.id);

      const { data: allMessages } = await supabase
        .from('messages')
        .select('id, sender_id, receiver_id, content, created_at, read_at')
        .or(`sender_id.eq.${currentUser.id},receiver_id.eq.${currentUser.id}`)
        .is('group_id', null)
        .order('created_at', { ascending: false });

      const lastMsgMap: Record<string, { lastAt: string; lastContent: string }> = {};
      const unreadCounts: Record<string, number> = {};

      if (currentUser.role === UserRole.TEACHER || currentUser.role === UserRole.STUDENT_SERVICE) {
        const parentConversationIds = Array.from(new Set(
          (allMessages || [])
            .map((msg) => msg.sender_id === currentUser.id ? msg.receiver_id : msg.sender_id)
            .filter((id): id is string => Boolean(id) && isParentMessagingId(id, schoolId))
        ));

        if (parentConversationIds.length > 0) {
          const parentContacts = buildParentMessagingUsers(schoolId, (students || []) as any[])
            .filter((parent) => parentConversationIds.includes(parent.id))
            .map((parent) => ({
              id: parent.id,
              auth_user_id: parent.id,
              name: parent.name,
              email: parent.email,
              role: 'parent' as const,
              avatar: parent.avatar,
            }));

          allContacts.push(...parentContacts);
        }
      }

      const allIds = new Set(allContacts.map(c => c.id));
      for (const msg of (allMessages || [])) {
        const otherId = msg.sender_id === currentUser.id ? msg.receiver_id : msg.sender_id;
        if (!otherId || !allIds.has(otherId)) continue;
        if (!lastMsgMap[otherId]) lastMsgMap[otherId] = { lastAt: msg.created_at, lastContent: msg.content };
        if (msg.receiver_id === currentUser.id && !msg.read_at) {
          unreadCounts[msg.sender_id] = (unreadCounts[msg.sender_id] || 0) + 1;
        }
      }

      const enriched = allContacts.map(c => ({
        ...c,
        unreadCount: unreadCounts[c.id] || 0,
        lastMessageAt: lastMsgMap[c.id]?.lastAt,
        lastMessage: lastMsgMap[c.id] ? ({ content: lastMsgMap[c.id].lastContent, created_at: lastMsgMap[c.id].lastAt } as Message) : undefined,
      }));

      enriched.sort((a, b) => {
        if (a.lastMessageAt && b.lastMessageAt) return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
        if (a.lastMessageAt) return -1;
        if (b.lastMessageAt) return 1;
        return a.name.localeCompare(b.name);
      });

      setContacts(enriched);
    } catch (err) { console.error('fetchContacts:', err); }
    finally { setIsLoadingContacts(false); }
  };

  // ── Fetch Groups ───────────────────────────────────────────
  const fetchGroups = async () => {
    if (!supabase) return;
    try {
      // Get groups where user is a member
      const { data: memberOf } = await supabase
        .from('message_group_members')
        .select('group_id')
        .eq('user_id', currentUser.id);

      const groupIds = (memberOf || []).map((m: any) => m.group_id);
      if (groupIds.length === 0) { setGroups([]); return; }

      const { data: groupData } = await supabase
        .from('message_groups')
        .select('*, message_group_members(*)')
        .in('id', groupIds)
        .eq('school_id', schoolId);

      if (!groupData) return;

      // Fetch last message per group
      const enrichedGroups: MessageGroup[] = await Promise.all(
        groupData.map(async (g: any) => {
          const { data: lastMsgs } = await supabase!
            .from('messages')
            .select('*')
            .eq('group_id', g.id)
            .order('created_at', { ascending: false })
            .limit(1);
          const lastMsg = lastMsgs?.[0];
          return {
            ...g,
            members: g.message_group_members as GroupMember[],
            lastMessageAt: lastMsg?.created_at,
            lastMessage: lastMsg,
          };
        })
      );

      enrichedGroups.sort((a, b) => {
        if (a.lastMessageAt && b.lastMessageAt) return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
        if (a.lastMessageAt) return -1;
        if (b.lastMessageAt) return 1;
        return a.name.localeCompare(b.name);
      });

      setGroups(enrichedGroups);
    } catch (err) { console.error('fetchGroups:', err); }
  };

  // ── Fetch Messages ─────────────────────────────────────────
  const fetchMessages = async (chat: ActiveChat) => {
    if (!supabase) return;
    setIsLoadingMessages(true);
    setMessages([]);
    try {
      let query;
      if (chat.kind === 'dm') {
        query = supabase
          .from('messages')
          .select('*')
          .or(`and(sender_id.eq.${currentUser.id},receiver_id.eq.${chat.contact.id}),and(sender_id.eq.${chat.contact.id},receiver_id.eq.${currentUser.id})`)
          .order('created_at', { ascending: true });
      } else if (chat.kind === 'group') {
        query = supabase
          .from('messages')
          .select('*')
          .eq('group_id', chat.group.id)
          .order('created_at', { ascending: true });
      } else {
        setMessages([]);
        return;
      }
      const { data, error } = await query;
      if (error) throw error;
      setMessages(data || []);

      // Mark DMs as read
      if (chat.kind === 'dm') {
        const unread = (data || []).filter(m => m.receiver_id === currentUser.id && !m.read_at);
        if (unread.length > 0) {
          await Promise.all(unread.map(m => markAsRead(m.id)));
          void fetchContacts();
        }
      }
    } catch (err) { console.error('fetchMessages:', err); }
    finally { setIsLoadingMessages(false); }
  };

  useEffect(() => {
    if (activeChat) void fetchMessages(activeChat);
  }, [activeChat]);

  // ── Send Message ───────────────────────────────────────────
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessage.trim() || !activeChat || !supabase) return;

    const isGroup = activeChat.kind === 'group';
    const messageData: any = {
      sender_id: currentUser.id,
      content: newMessage.trim(),
      school_id: schoolId,
      ...(isGroup && activeChat.kind === 'group'
        ? { group_id: activeChat.group.id, receiver_id: null }
        : activeChat.kind === 'dm'
        ? { receiver_id: activeChat.contact.id, group_id: null }
        : { receiver_id: null, group_id: null }),
    };

    const optimistic: Message = { id: `opt-${Date.now()}`, ...messageData, created_at: new Date().toISOString() };
    setMessages(prev => [...prev, optimistic]);
    setNewMessage('');

    try {
      const { data, error } = await supabase.from('messages').insert([messageData]).select().single();
      if (error) throw error;
      setMessages(prev => prev.map(m => m.id === optimistic.id ? data : m));
      if (isGroup) {
        void fetchGroups();
      } else {
        void fetchContacts();
      }
    } catch (err) {
      console.error('sendMessage:', err);
      setMessages(prev => prev.filter(m => m.id !== optimistic.id));
    }
  };

  // ── Delete Message ─────────────────────────────────────────
  const handleDeleteMessage = async (messageId: string) => {
    if (!supabase) return;
    try {
      const { error } = await supabase.from('messages').delete().eq('id', messageId);
      if (error) throw error;
      setMessages(prev => prev.filter(m => m.id !== messageId));
      setDeletingMessageId(null);
      if (activeChat?.kind === 'group') {
        void fetchGroups();
      } else {
        void fetchContacts();
      }
    } catch (err) { console.error('deleteMessage:', err); }
  };

  const markAsRead = async (messageId: string) => {
    if (!supabase) return;
    await supabase.from('messages').update({ read_at: new Date().toISOString() }).eq('id', messageId);
  };

  // ── Create Group ───────────────────────────────────────────
  const handleCreateGroup = async () => {
    if (!supabase || !newGroupName.trim() || selectedMemberIds.size === 0) {
      setCreateGroupError('Please enter a group name and select at least one member.');
      return;
    }
    setIsCreatingGroup(true);
    setCreateGroupError(null);
    try {
      const { data: group, error: gErr } = await supabase
        .from('message_groups')
        .insert([{ name: newGroupName.trim(), created_by: currentUser.id, school_id: schoolId }])
        .select()
        .single();
      if (gErr) throw gErr;

      // Add creator as member
      const members = [
        { group_id: group.id, user_id: currentUser.id, user_role: currentUser.role, user_name: currentUser.name, user_avatar: currentUser.avatar },
        ...contacts.filter(c => selectedMemberIds.has(c.id)).map(c => ({
          group_id: group.id, user_id: c.id, user_role: c.role, user_name: c.name, user_avatar: c.avatar,
        })),
      ];
      const { error: mErr } = await supabase.from('message_group_members').insert(members);
      if (mErr) throw mErr;

      setIsCreateGroupOpen(false);
      setNewGroupName('');
      setSelectedMemberIds(new Set());
      await fetchGroups();
      // Open the newly created group
      setGroups(prev => {
        const newGroup = prev.find(g => g.id === group.id);
        if (newGroup) setActiveChat({ kind: 'group', group: newGroup });
        return prev;
      });
    } catch (err) {
      console.error('createGroup:', err);
      setCreateGroupError('Failed to create group. Please try again.');
    } finally { setIsCreatingGroup(false); }
  };

  // ── Add Member ─────────────────────────────────────────────
  const handleAddMember = async (contact: Contact) => {
    if (!supabase || activeChat?.kind !== 'group') return;
    setAddingMemberId(contact.id);
    try {
      const { error } = await supabase.from('message_group_members').insert([{
        group_id: (activeChat as any).group.id,
        user_id: contact.id,
        user_role: contact.role,
        user_name: contact.name,
        user_avatar: contact.avatar,
      }]);
      if (error) throw error;
      await fetchGroups();
      setIsAddMemberOpen(false);
    } catch (err) { console.error('addMember:', err); }
    finally { setAddingMemberId(null); }
  };

  // ── Remove Member ──────────────────────────────────────────
  const handleRemoveMember = async (memberId: string) => {
    if (!supabase || activeChat?.kind !== 'group') return;
    try {
      await supabase.from('message_group_members').delete().eq('group_id', (activeChat as any).group.id).eq('user_id', memberId);
      await fetchGroups();
    } catch (err) { console.error('removeMember:', err); }
  };

  // ── Helpers ────────────────────────────────────────────────
  const filteredContacts = useMemo(() => {
    if (!searchQuery.trim()) return contacts;
    const q = searchQuery.toLowerCase();
    return contacts.filter(c => c.name.toLowerCase().includes(q) || c.email?.toLowerCase().includes(q));
  }, [contacts, searchQuery]);

  const groupedContacts = useMemo(() => {
    const g: Record<string, { label: string; icon: string; color: string; bgColor: string; contacts: Contact[] }> = {
      teacher: { label: 'Teachers', icon: 'fa-chalkboard-teacher', color: 'text-amber-400', bgColor: 'bg-amber-400/10', contacts: [] },
      student: { label: 'Students', icon: 'fa-user-graduate', color: 'text-[#4ea59d]', bgColor: 'bg-[#4ea59d]/10', contacts: [] },
      student_service: { label: 'Student Services', icon: 'fa-headset', color: 'text-purple-400', bgColor: 'bg-purple-400/10', contacts: [] },
      parent: { label: 'Parents', icon: 'fa-people-roof', color: 'text-emerald-400', bgColor: 'bg-emerald-400/10', contacts: [] },
    };
    for (const c of filteredContacts) { if (g[c.role]) g[c.role].contacts.push(c); }
    return g;
  }, [filteredContacts]);

  const filteredGroups = useMemo(() => {
    if (!searchQuery.trim()) return groups;
    const q = searchQuery.toLowerCase();
    return groups.filter(g => g.name.toLowerCase().includes(q));
  }, [groups, searchQuery]);

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    const date = new Date(iso);
    const diffHrs = (Date.now() - date.getTime()) / 3_600_000;
    if (diffHrs < 24) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (diffHrs < 168) return date.toLocaleDateString([], { weekday: 'short' });
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  const getRoleColor = (role: Contact['role']) => {
    if (role === 'teacher') return 'text-amber-400';
    if (role === 'student_service') return 'text-purple-400';
    if (role === 'parent') return 'text-emerald-400';
    return 'text-[#4ea59d]';
  };

  const activeChatTitle = activeChat?.kind === 'dm' 
    ? activeChat.contact.name 
    : activeChat?.kind === 'group' 
    ? activeChat.group.name 
    : activeChat?.kind === 'system' 
    ? 'System Alerts' 
    : '';
  const activeChatAvatar = activeChat?.kind === 'dm'
    ? (activeChat.contact.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(activeChat.contact.name)}&background=4ea59d&color=fff`)
    : null;

  // Members NOT yet in group — for Add Member modal
  const nonMembers = useMemo(() => {
    if (activeChat?.kind !== 'group') return [];
    const members = activeChat.group.members || [];
    const memberIds = new Set(members.map(m => m.user_id));
    return contacts.filter(c => !memberIds.has(c.id));
  }, [contacts, activeChat]);

  return (
    <div className="flex flex-col md:flex-row bg-[#f6f1e8] rounded-[24px] md:rounded-[40px] border border-[#e2d6c2] min-h-[500px] md:h-[700px] overflow-hidden shadow-[0_22px_48px_rgba(95,79,53,0.10)]">
      {/* ──────────────── SIDEBAR ──────────────── */}
      <div className={`w-full md:w-80 border-r border-[#ddd1bd] flex flex-col bg-[#ebe4d6] ${activeChat ? 'hidden md:flex' : 'flex'}`}>
        {/* Header */}
        <div className="p-5 border-b border-[#ddd1bd] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight flex items-center gap-3">
              <i className="fa-solid fa-comments text-[#4ea59d]"></i> Messages
            </h3>
            <button
              type="button" onClick={() => { setIsCreateGroupOpen(true); setCreateGroupError(null); setNewGroupName(''); setSelectedMemberIds(new Set()); }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#4ea59d]/20 hover:bg-[#4ea59d]/30 border border-[#4ea59d]/30 text-[#4ea59d] rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
              title="Create Group"
            >
              <i className="fa-solid fa-user-group text-[9px]"></i> New Group
            </button>
          </div>
          <div className="relative">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs pointer-events-none"></i>
            <input aria-label="Action"
              type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search contacts & groups..."
              className="w-full bg-[#f6f1e8] border border-[#d7c8b2] rounded-2xl py-2.5 pl-9 pr-8 text-xs text-slate-900 focus:outline-none focus:border-[#4ea59d] transition-all placeholder:text-slate-500"
            />
            {searchQuery && (
              <button aria-label="Action" type="button" onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 transition-colors">
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>
        </div>

        {/* Contact list */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2">
          {isLoadingContacts ? (
            <div className="flex flex-col items-center justify-center h-full space-y-4 opacity-50">
              <div className="w-8 h-8 border-4 border-[#4ea59d] border-t-transparent rounded-full animate-spin"></div>
              <p className="text-[10px] font-black uppercase tracking-widest text-[#4ea59d]">Loading...</p>
            </div>
          ) : (
            <>
              {/* ── One-click class group chats (teachers only) ── */}
              {currentUser.role === UserRole.TEACHER && !searchQuery && (
                <ClassGroupSuggestions
                  variant="lms"
                  schoolId={schoolId}
                  teacherId={currentUser.teacherId || currentUser.id}
                  creator={{ id: currentUser.id, name: currentUser.name, role: 'teacher', avatar: currentUser.avatar, joinGroup: true }}
                  onChanged={() => { setIsGroupsCollapsed(false); void fetchGroups(); }}
                />
              )}

              {/* ── GROUP CHATS Section ── */}
              {filteredGroups.length > 0 && (
                <div>
                  <button
                    type="button" onClick={() => setIsGroupsCollapsed(p => !p)}
                    className="w-full flex items-center justify-between px-4 py-3 mt-1 rounded-2xl bg-[#f6f1e8] border border-[#d7c8b2] hover:bg-[#efe7da] transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-7 h-7 rounded-lg bg-indigo-500/20 flex items-center justify-center">
                        <i className="fa-solid fa-user-group text-sm text-indigo-400"></i>
                      </div>
                      <span className="text-xs font-black uppercase tracking-widest text-indigo-400">Group Chats</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/5 text-indigo-400 opacity-70">{filteredGroups.length}</span>
                    </div>
                    <i className={`fa-solid fa-chevron-right text-xs text-slate-400 transition-transform duration-300 ${isGroupsCollapsed ? '' : 'rotate-90'}`}></i>
                  </button>
                  {!isGroupsCollapsed && (
                    <div className="space-y-0.5 mt-1">
                      {filteredGroups.map(grp => {
                        const isActive = activeChat?.kind === 'group' && activeChat.group.id === grp.id;
                        return (
                          <button key={grp.id} type="button" onClick={() => setActiveChat({ kind: 'group', group: grp })}
                            className={`w-full p-3 rounded-2xl flex items-center gap-3 transition-all ${isActive ? 'bg-indigo-500/20 border border-indigo-500/40 text-slate-900' : 'hover:bg-[#f6f1e8] text-slate-700'}`}
                          >
                            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0">
                              <i className="fa-solid fa-users text-indigo-400"></i>
                            </div>
                            <div className="flex-1 text-left min-w-0">
                              <div className="flex justify-between items-center">
                                <h4 className="text-xs font-black truncate">{grp.name}</h4>
                                <span className="text-[8px] font-bold text-slate-500 shrink-0">{formatTime(grp.lastMessageAt)}</span>
                              </div>
                              <p className="text-[10px] truncate text-slate-400 mt-0.5">
                                {grp.lastMessage ? grp.lastMessage.content : `${(grp.members || []).length} members`}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ── DIRECT MESSAGES ── */}
              {filteredContacts.length === 0 && filteredGroups.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-32 opacity-40 text-center px-4">
                  <i className="fa-solid fa-magnifying-glass text-2xl mb-2 text-slate-400"></i>
                  <p className="text-xs font-black text-slate-400 uppercase tracking-widest">No results for "{searchQuery}"</p>
                </div>
              ) : (
                (Object.entries(groupedContacts) as [string, { label: string; icon: string; color: string; bgColor: string; contacts: Contact[] }][]).map(([roleKey, group]) => {
                  if (group.contacts.length === 0) return null;
                  const isCollapsed = collapsedGroups[roleKey];
                  const hasUnread = group.contacts.some(c => (c.unreadCount ?? 0) > 0 && !(activeChat?.kind === 'dm' && activeChat.contact.id === c.id));
                  return (
                    <div key={roleKey}>
                      <button
                        type="button" onClick={() => setCollapsedGroups(prev => ({ ...prev, [roleKey]: !prev[roleKey] }))}
                        className={`w-full flex items-center justify-between px-4 py-3 mt-1 rounded-2xl border transition-all ${isCollapsed ? 'bg-[#f1ebdf] border-[#e2d6c2] hover:bg-[#ece4d6]' : 'bg-[#f6f1e8] border-[#d7c8b2] hover:bg-[#efe7da]'}`}
                      >
                        <div className="flex items-center gap-3">
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${group.bgColor}`}>
                            <i className={`fa-solid ${group.icon} text-sm ${group.color}`}></i>
                          </div>
                          <span className={`text-xs font-black uppercase tracking-widest ${group.color}`}>{group.label}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#efe7da] ${group.color} opacity-70`}>{group.contacts.length}</span>
                          {hasUnread && <span className="w-2 h-2 rounded-full bg-[#fa6d64] animate-pulse"></span>}
                        </div>
                        <i className={`fa-solid fa-chevron-right text-xs text-slate-400 transition-transform duration-300 ${isCollapsed ? '' : 'rotate-90'}`}></i>
                      </button>
                      {!isCollapsed && (
                        <div className="space-y-0.5 mt-1">
                          {group.contacts.map(contact => {
                            const isActive = activeChat?.kind === 'dm' && activeChat.contact.id === contact.id;
                            return (
                              <button key={contact.id} type="button" onClick={() => setActiveChat({ kind: 'dm', contact })}
                                className={`w-full p-3 rounded-2xl flex items-center gap-3 transition-all ${isActive ? 'bg-[#4ea59d] text-slate-900 shadow-lg shadow-[#4ea59d]/20' : 'hover:bg-[#f6f1e8] text-slate-700'}`}
                              >
                                <div className="relative shrink-0">
                                  <img src={contact.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(contact.name)}&background=4ea59d&color=fff`}
                                    className="w-10 h-10 rounded-xl object-cover" alt={contact.name} />
                                  <div className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-[#ebe4d6]"></div>
                                </div>
                                <div className="flex-1 text-left min-w-0">
                                  <div className="flex justify-between items-center gap-1">
                                    <h4 className={`text-xs font-black truncate ${contact.unreadCount && contact.unreadCount > 0 && !isActive ? 'text-slate-900' : ''}`}>{contact.name}</h4>
                                    <span className={`text-[8px] font-bold shrink-0 ${isActive ? 'text-slate-700' : 'text-slate-500'}`}>{formatTime(contact.lastMessageAt)}</span>
                                  </div>
                                  <div className="flex items-center justify-between gap-1 mt-0.5">
                                    <p className={`text-[10px] truncate ${isActive ? 'text-slate-700' : contact.lastMessage ? 'text-slate-400' : getRoleColor(contact.role)}`}>
                                      {contact.lastMessage 
                                        ? contact.lastMessage.content 
                                        : (contact.studentschool_id || contact.teacherschool_id || contact.staffschool_id || contact.role.replace('_', ' '))}
                                    </p>
                                    {contact.unreadCount && contact.unreadCount > 0 && !isActive
                                      ? <span className="shrink-0 flex h-4 w-4 items-center justify-center rounded-full bg-[#fa6d64] text-[9px] font-black text-white animate-pulse">{contact.unreadCount > 9 ? '9+' : contact.unreadCount}</span>
                                      : null}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {isCollapsed && hasUnread && (
                        <div className="mx-2 mb-1 px-3 py-1.5 rounded-xl bg-[#fa6d64]/10 border border-[#fa6d64]/20">
                          <p className="text-[9px] font-black text-[#fa6d64] uppercase tracking-widest">
                            {group.contacts.filter(c => (c.unreadCount ?? 0) > 0).length} unread
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#ddd1bd]">
          <p className="text-[9px] font-black uppercase tracking-widest text-slate-600 text-center">
            {contacts.length} contacts · {groups.length} groups
          </p>
        </div>
      </div>

      {/* ──────────────── MAIN CHAT AREA ──────────────── */}
      <div className={`w-full flex-1 flex flex-col relative ${activeChat ? 'flex' : 'hidden md:flex'}`}>
        {/* Monitoring Alert Banner */}
        <div className="bg-[#f6f1e8] border-b border-[#ddd1bd] px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-shield-check text-amber-600 text-sm"></i>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.15em] text-amber-700/80 mb-0.5">Safeguarding Active</p>
              <p className="text-[9px] font-bold text-slate-500/80 line-clamp-1">Communications monitored for safety and compliance.</p>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-500/5 border border-slate-500/10">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <span className="text-[8px] font-black uppercase tracking-widest text-slate-400">System Secure</span>
          </div>
        </div>
        {activeChat ? (
          <>
            {/* Chat Header */}
            <div className="p-4 sm:p-5 border-b border-[#ddd1bd] flex items-center justify-between bg-[#efe7da] gap-3">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveChat(null)}
                  className="md:hidden flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#ebe4d6] border border-[#d7c8b2] text-slate-800 text-[10px] font-black uppercase tracking-widest shrink-0"
                >
                  <i className="fa-solid fa-arrow-left"></i> Back
                </button>
                {activeChat.kind === 'dm' ? (
                  <div className="relative">
                    <img src={activeChatAvatar!} className="w-10 h-10 rounded-xl object-cover" alt={activeChatTitle} />
                    <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-[#efe7da]"></div>
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/20 flex items-center justify-center">
                    <i className="fa-solid fa-users text-indigo-400"></i>
                  </div>
                )}
                <div>
                  <h4 className="text-sm font-black text-slate-900">{activeChatTitle}</h4>
                  {activeChat.kind === 'dm' ? (
                    <p className={`text-[10px] font-black uppercase tracking-widest ${getRoleColor(activeChat.contact.role)}`}>
                      {activeChat.contact.studentschool_id || activeChat.contact.teacherschool_id || activeChat.contact.staffschool_id || activeChat.contact.role.replace('_', ' ')}
                    </p>
                  ) : activeChat.kind === 'group' ? (
                    <p className="text-[10px] text-indigo-400 font-black uppercase tracking-widest">
                      {(activeChat.group.members || []).length} members
                      {' · '}
                      {(activeChat.group.members || []).map((m: any) => m.user_name.split(' ')[0]).join(', ')}
                    </p>
                  ) : (
                    <p className="text-[10px] text-slate-400 font-black uppercase tracking-widest">System Channel</p>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                {activeChat.kind === 'group' && (
                  <button
                    type="button" onClick={() => setIsAddMemberOpen(true)}
                    title="Add member"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400 hover:bg-indigo-500/30 transition-all text-[10px] font-black uppercase tracking-widest"
                  >
                    <i className="fa-solid fa-user-plus text-xs"></i> Add
                  </button>
                )}
                <button aria-label="Action" type="button" onClick={() => setActiveChat(null)} title="Close"
                  className="w-9 h-9 rounded-xl bg-[#f1ebdf] flex items-center justify-center text-white hover:text-white hover:bg-[#e8dfd1] transition-all">
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-4">
              {isLoadingMessages ? (
                <div className="flex items-center justify-center h-full">
                  <div className="w-8 h-8 border-4 border-[#4ea59d] border-t-transparent rounded-full animate-spin"></div>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full opacity-20">
                  <i className="fa-solid fa-message text-6xl mb-4"></i>
                  <p className="text-sm font-black uppercase tracking-[0.2em]">Start a conversation</p>
                </div>
              ) : (
                messages.map(msg => {
                  const isOwn = msg.sender_id === currentUser.id;
                  const isOpt = msg.id.startsWith('opt-');
                  const isConfirming = deletingMessageId === msg.id;

                  // For group messages, find sender name
                  const senderMember = activeChat.kind === 'group'
                    ? (activeChat.group.members || []).find(m => m.user_id === msg.sender_id)
                    : null;

                  return (
                    <div key={msg.id} className={`flex ${isOwn ? 'justify-end' : 'justify-start'} group`}>
                      {!isOwn && activeChat.kind === 'group' && (
                        <img
                          src={senderMember?.user_avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(senderMember?.user_name || 'User')}&background=4ea59d&color=fff`}
                          className="w-7 h-7 rounded-lg object-cover mr-2 mt-auto shrink-0" alt=""
                        />
                      )}
                      {!isOwn && activeChat.kind === 'dm' && (
                        <img src={activeChatAvatar!} className="w-7 h-7 rounded-lg object-cover mr-2 mt-auto shrink-0" alt="" />
                      )}
                      <div className="max-w-[70%] space-y-0.5">
                        {!isOwn && activeChat.kind === 'group' && senderMember && (
                          <p className="text-[9px] font-black uppercase tracking-widest text-slate-500 pl-1">{senderMember.user_name}</p>
                        )}
                        <div className={`px-4 py-3 rounded-2xl text-sm leading-relaxed relative ${
                          isOwn
                            ? `bg-[#4ea59d] text-slate-900 rounded-tr-sm shadow-lg shadow-[#4ea59d]/10 ${isOpt ? 'opacity-60' : ''}`
                            : 'bg-[#efe7da] text-slate-700 border border-[#ddd1bd] rounded-tl-sm'
                        }`}>
                          {isConfirming ? (
                            <div className="flex items-center gap-3">
                              <span className="font-bold text-[10px] uppercase tracking-widest text-rose-200">Delete?</span>
                              <button type="button" onClick={() => void handleDeleteMessage(msg.id)} className="px-3 py-1 bg-rose-500 text-white rounded-lg text-[9px] font-black uppercase hover:bg-rose-600 transition-all">Yes</button>
                              <button type="button" onClick={() => setDeletingMessageId(null)} className="px-3 py-1 bg-[#e8dfd1] text-white rounded-lg text-[9px] font-black uppercase hover:bg-[#ddd1bd] transition-all">No</button>
                            </div>
                          ) : (
                            <>
                              {msg.content}
                              {isOwn && !isOpt && (
                                <button aria-label="Action" type="button" onClick={() => setDeletingMessageId(msg.id)}
                                  className="absolute -left-9 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-[#efe7da] flex items-center justify-center text-white hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-all"
                                  title="Delete">
                                  <i className="fa-solid fa-trash-can text-[9px]"></i>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                        <p className={`text-[8px] font-black uppercase tracking-widest text-slate-600 px-1 ${isOwn ? 'text-right' : 'text-left'}`}>
                          {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {isOwn && !isOpt && (
                            <span className="ml-1">{msg.read_at ? <i className="fa-solid fa-check-double text-[#4ea59d]"></i> : <i className="fa-solid fa-check opacity-60"></i>}</span>
                          )}
                          {isOpt && <span className="ml-1 opacity-40"><i className="fa-solid fa-clock"></i></span>}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="p-5 bg-[#efe7da] border-t border-[#ddd1bd]">
              <form onSubmit={e => void handleSendMessage(e)} className="flex gap-3">
                <input aria-label="Action"
                  type="text" value={newMessage} onChange={e => setNewMessage(e.target.value)}
                  placeholder={`Message ${activeChatTitle}...`}
                  className="flex-1 bg-[#f6f1e8] border border-[#d7c8b2] rounded-2xl py-3.5 px-5 text-sm text-slate-900 focus:outline-none focus:border-[#4ea59d] transition-all placeholder:text-slate-500"
                />
                <button aria-label="Action" type="submit" disabled={!newMessage.trim()}
                  className="w-12 h-12 bg-[#4ea59d] text-white rounded-2xl flex items-center justify-center hover:bg-[#3d8c85] transition-all shadow-lg disabled:opacity-40 group shrink-0">
                  <i className="fa-solid fa-paper-plane group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform text-sm"></i>
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center opacity-40">
            <div className="w-32 h-32 bg-[#4ea59d]/20 rounded-[40px] flex items-center justify-center text-[60px] text-[#4ea59d] mb-8 animate-pulse">
              <i className="fa-solid fa-comments"></i>
            </div>
            <h3 className="text-2xl font-black text-slate-900 uppercase tracking-[0.3em]">Select a chat</h3>
            <p className="text-[10px] text-slate-400 font-black uppercase tracking-widest mt-2">Direct message or group chat</p>
          </div>
        )}
      </div>

      {/* ──────────────── CREATE GROUP MODAL ──────────────── */}
      {isCreateGroupOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm rounded-[40px]">
          <div className="bg-[#0d2624] border border-white/20 rounded-[32px] shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            <div className="p-6 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-indigo-500/20 rounded-xl flex items-center justify-center">
                  <i className="fa-solid fa-user-group text-indigo-400"></i>
                </div>
                <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">Create Group</h3>
              </div>
              <button aria-label="Action" type="button" onClick={() => setIsCreateGroupOpen(false)} className="w-8 h-8 rounded-xl bg-white/5 flex items-center justify-center text-slate-400 hover:text-slate-900 transition-all">
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="p-6 space-y-5">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2 block">Group Name</label>
                <input aria-label="Action"
                  type="text" value={newGroupName} onChange={e => setNewGroupName(e.target.value)}
                  placeholder="e.g. Grade 5 Science Team"
                  className="w-full bg-white/5 border border-white/10 rounded-2xl py-3 px-4 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 transition-all placeholder:text-slate-600"
                />
              </div>
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2 block">
                  Add Members <span className="text-indigo-400">({selectedMemberIds.size} selected)</span>
                </label>
                <div className="max-h-52 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                  {contacts.map(c => {
                    const selected = selectedMemberIds.has(c.id);
                    return (
                      <button key={c.id} type="button"
                        onClick={() => setSelectedMemberIds(prev => { const s = new Set(prev); selected ? s.delete(c.id) : s.add(c.id); return s; })}
                        className={`w-full flex items-center gap-3 p-3 rounded-2xl transition-all ${selected ? 'bg-indigo-500/20 border border-indigo-500/40' : 'hover:bg-white/5 border border-transparent'}`}
                      >
                        <img src={c.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(c.name)}&background=4ea59d&color=fff`}
                          className="w-8 h-8 rounded-lg object-cover shrink-0" alt={c.name} />
                        <div className="flex-1 text-left">
                          <p className="text-xs font-black text-slate-900">{c.name}</p>
                          <p className={`text-[9px] font-bold uppercase ${getRoleColor(c.role)}`}>{c.role.replace('_', ' ')}</p>
                        </div>
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${selected ? 'bg-indigo-500 border-indigo-500' : 'border-white/20'}`}>
                          {selected && <i className="fa-solid fa-check text-[8px] text-slate-900"></i>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
              {createGroupError && (
                <p className="text-[10px] font-black text-rose-400 uppercase tracking-widest">{createGroupError}</p>
              )}
              <button
                type="button" onClick={() => void handleCreateGroup()}
                disabled={isCreatingGroup || !newGroupName.trim() || selectedMemberIds.size === 0}
                className="w-full py-3 bg-indigo-500 hover:bg-indigo-600 text-white rounded-2xl text-sm font-black uppercase tracking-widest transition-all disabled:opacity-40 shadow-lg shadow-indigo-500/20"
              >
                {isCreatingGroup ? <span className="flex items-center justify-center gap-2"><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> Creating...</span> : 'Create Group'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── ADD MEMBER MODAL ──────────────── */}
      {isAddMemberOpen && activeChat?.kind === 'group' && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm rounded-[40px]">
          <div className="bg-[#0d2624] border border-white/20 rounded-[32px] shadow-2xl w-full max-w-sm mx-4 overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">Add Members</h3>
              <button aria-label="Action" type="button" onClick={() => setIsAddMemberOpen(false)} className="w-8 h-8 rounded-xl bg-white/5 flex items-center justify-center text-slate-400 hover:text-slate-900 transition-all">
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="p-4">
              {/* Current members */}
              <p className="text-[9px] font-black uppercase tracking-widest text-slate-500 mb-2">Current Members</p>
              <div className="flex flex-wrap gap-2 mb-4">
                {activeChat.kind === 'group' && (activeChat.group.members || []).map((m: any) => (
                  <div key={m.user_id} className="flex items-center gap-1.5 bg-white/5 rounded-xl px-2.5 py-1.5">
                    <img src={m.user_avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(m.user_name)}&background=4ea59d&color=fff`}
                      className="w-5 h-5 rounded-md object-cover" alt="" />
                    <span className="text-[10px] font-bold text-slate-900">{m.user_name.split(' ')[0]}</span>
                    {m.user_id !== currentUser.id && activeChat.kind === 'group' && activeChat.group.created_by === currentUser.id && (
                      <button aria-label="Action" type="button" onClick={() => void handleRemoveMember(m.user_id)} className="text-slate-500 hover:text-rose-400 transition-colors ml-0.5">
                        <i className="fa-solid fa-xmark text-[8px]"></i>
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Add new members */}
              <p className="text-[9px] font-black uppercase tracking-widest text-slate-500 mb-2">Add to Group</p>
              {nonMembers.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">All contacts are already in this group.</p>
              ) : (
                <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
                  {nonMembers.map(c => (
                    <button key={c.id} type="button" onClick={() => void handleAddMember(c)} disabled={addingMemberId === c.id}
                      className="w-full flex items-center gap-3 p-3 rounded-2xl hover:bg-indigo-500/20 hover:border-indigo-500/30 border border-transparent transition-all"
                    >
                      <img src={c.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(c.name)}&background=4ea59d&color=fff`}
                        className="w-8 h-8 rounded-lg object-cover shrink-0" alt="" />
                      <div className="flex-1 text-left">
                        <p className="text-xs font-black text-slate-900">{c.name}</p>
                        <p className={`text-[9px] font-bold uppercase ${getRoleColor(c.role)}`}>{c.role.replace('_', ' ')}</p>
                      </div>
                      {addingMemberId === c.id
                        ? <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin shrink-0"></div>
                        : <i className="fa-solid fa-plus text-indigo-400 text-xs"></i>
                      }
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Messaging;

