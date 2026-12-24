-- READ-ONLY CHECK: why a parent cannot see a class group chat.
-- Changes nothing. Paste into Supabase -> SQL Editor -> Run.
--
-- One row per class chat:
--   parents_in_chat      parents added to the chat
--   parents_can_see_it   of those, parents whose login email matches a
--                        student's parent email (they will see the chat)
--   parents_cannot       parents whose saved id matches no student's parent
--                        email any more (email changed or removed after the
--                        chat was made). "Add N new" on the class card adds
--                        them again with the right email.
select g.name                                                     as class_chat,
       count(*) filter (where m.user_id like 'parent:%')          as parents_in_chat,
       count(*) filter (where m.user_id like 'parent:%' and ok.hit) as parents_can_see_it,
       count(*) filter (where m.user_id like 'parent:%' and not ok.hit) as parents_cannot,
       (select count(*) from public.messages x where x.group_id = g.id) as messages
  from public.message_groups g
  join public.message_group_members m on m.group_id = g.id
  cross join lateral (
    select exists (
      select 1 from public.students s
       where s.school_id::text = g.school_id::text
         and m.user_id in ('parent:' || s.school_id || ':' || lower(btrim(s.parent_email)),
                           'parent:' || s.school_id || ':' || lower(btrim(s.secondary_parent_email)))
    ) as hit
  ) ok
 where g.name like '%Class Chat'
 group by g.id, g.name
 order by g.name;
