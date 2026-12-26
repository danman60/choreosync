# ChoreoSync owner coverage

One account owns the music. REST paths below follow `/api/v1`. MCP uses the operation names. Times and lengths are in seconds unless a field says otherwise.

| Page and task | Operation | Method and path |
| --- | --- | --- |
| Projects, see names, creation times and song counts | list_projects | GET /projects |
| Projects, start an empty project | create_project | POST /projects |
| Projects, change its name | rename_project | PATCH /projects/{project_id} |
| Project, open it and browse songs with lengths, tempo, routine settings and job states | list_songs | GET /projects/{project_id}/songs |
| Song, inspect parts, counts of eight, tempo, choices and current cut | get_song | GET /songs/{song_id} |
| Project or song, choose routine type or custom length | set_routine | PATCH /songs/{song_id}/routine |
| Song, set or remove choices for parts, including clearing all | set_section_choices | PATCH /songs/{song_id}/sections |
| Song, get recital details for the saved cut | get_recital_details | GET /songs/{song_id}/recital |
| Project or song, download one finished cut | get_cut_download | GET /songs/{song_id}/download |
| Project, download finished cuts together | list_cut_downloads | GET /projects/{project_id}/downloads |

## Outside the API

| Page and task | Why |
| --- | --- |
| Home, login, email links, callback, account details and sign out | Navigation, identity and email stay in the browser. |
| Projects and project, delete a project or song | Removes music permanently. |
| Project, upload songs | The page sends a local File directly to storage and inserts a row. It has no upload address and confirmation flow. |
| Project or song, find parts individually or in bulk, retry, tap or change tempo | Runs analysis again and resets choices. Paid compute stays out. |
| Song, make or remake the cut | Paid compute and replaces the previous file. |
| Song, versions and section notes | Only one cut is saved. The editor stores part choices and a cut note, with no separate section text or history. |
| Song, play, seek, audition parts, view waveforms or open help | Player controls stay on the page. Original recordings stay private. |
| Project, package a ZIP | The browser packages the downloads. Each returned cut address expires after one hour. |
| Song, save the StudioBeat JSON file | The browser formats the file in milliseconds. The API gives its details in seconds. |
| Settings, create, copy or take back keys and connect Claude | Only the signed in owner manages access. |

The estimates in `modal/README.md` are about $0.10 per analysis and $0.02 per cut per song on Modal. The current routes use `src/lib/song-job.ts` and FFmpeg on the server. No per song price for that runtime is recorded. Neither job is exposed.
