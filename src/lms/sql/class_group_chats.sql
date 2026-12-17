-- ============================================================
-- Class group chats (one click: teachers + students + parents)
-- Run this in your Supabase SQL Editor. Safe to run again.
--
-- Links a group chat to the class it was made for, so the app knows a
-- class already has one (and can offer "add new members" instead of
-- making a duplicate). The app still works before this is run: it then
-- recognises class chats by their name ("<Class> · Class Chat").
-- ============================================================

alter table public.message_groups add column if not exists class_id text;

-- Only one class chat per class per school (also stops double-clicks
-- from creating two groups).
create unique index if not exists message_groups_school_class_uidx
  on public.message_groups (school_id, class_id)
  where class_id is not null;

-- Link any class chats that were created before this column existed
-- (if a class has several with the same name, the oldest one is linked).
with candidates as (
  select distinct on (g.school_id, c.id) g.id as group_id, c.id::text as class_id
  from public.message_groups g
  join public.classes c
    on g.school_id::text = c.school_id::text
   and g.name = c.name || ' · Class Chat'
  where g.class_id is null
    and not exists (
      select 1 from public.message_groups g2
      where g2.school_id = g.school_id and g2.class_id = c.id::text
    )
  order by g.school_id, c.id, g.created_at
)
update public.message_groups g
set class_id = candidates.class_id
from candidates
where g.id = candidates.group_id;
