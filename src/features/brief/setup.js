// Prints what to paste into Supabase, or, once that is done, the link for the Alexa skill.
import { config, voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { createTasks } from '../tasks/index.js'
import { createUpdates } from '../updates/index.js'
import { createVox, voxClient } from '../vox/index.js'
import { createBrief } from './index.js'

const sql = (user) => `-- A public place for one small file: the Alexa brief. Only your own login can write there.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voxter-brief', 'voxter-brief', true, 51200, array['application/json'])
on conflict (id) do nothing;

create policy "Voxter brief: owner only" on storage.objects
  for all to authenticated
  using (bucket_id = 'voxter-brief' and (select auth.uid()) = '${user}' and (select auth.jwt() ->> 'client_id') is null)
  with check (bucket_id = 'voxter-brief' and (select auth.uid()) = '${user}' and (select auth.jwt() ->> 'client_id') is null);`

const db = openDb(voxterDbPath)
const settings = createSettings(db)
const tasks = createTasks(db)
const vox = createVox({ client: voxClient({ url: config.supabaseUrl, key: config.supabaseKey, settings }), tasks, listName: config.voxListName, alexaFolderName: config.alexaFolderName })
const brief = createBrief({ settings, tasks, updates: createUpdates(db), vox, site: config.voxSite })

const user = await vox.userId().catch(() => null)
if (!user) {
  console.log('Sign in to Vox first: npm run vox')
  process.exitCode = 1
} else {
  settings.remove('brief.last')
  try {
    await brief.publish()
    console.log(`The brief is online. Anyone with this link can read it, so share it only with the Alexa skill:\n\n${brief.link()}\n`)
    if (!config.alexaBrief) console.log('Set ALEXA_BRIEF=on in .env and restart Voxter to keep it up to date.')
  } catch (error) {
    console.log(`Could not upload yet (${error.message}).\n\nIn the Supabase dashboard, open SQL Editor, paste this and press Run. Then run "npm run alexa" again.\n\n${sql(user)}\n`)
    process.exitCode = 1
  }
}
db.close()
