Local api/v1 only. No push or deploy. 10 operations (6 read, 4 write), 231 scripted checks passed. Lead kit 373a830 unchanged.
Evidence in /srv/data/api/choreosync-run (stack stopped). Recheck there with `source local.sh && docker compose up -d`, wait for auth and storage, then run `./prove on`, `./prove off`, `./prove missing`, `docker compose stop`. Build again with `./run.sh build` if needed.
Use auth.users because profiles are prepared on dashboard entry. Local base tables reconstructed from app types and archived storage rules. Verify actual schema and policies before release. The shared sign in helper may replace an open reset link.
Lead only after review, snapshot, apply migrations/202612250001_api_keys.sql, deploy with API_STUDIOS empty, add SUPABASE_SERVICE_ROLE_KEY server side and enable only synthetic account ids. Disable by clearing API_STUDIOS and redeploying. Keep tables on code rollback. Undo SQL destroys key history.

Owner checks
1 pass “a full set of working apis and mpcps for all apps” for ChoreoSync, check2.log. 2 pass OPERATIONS.md maps each page. 3 n/a new feature. 4 pass ui.log, regression2.log, four write pictures. 5 n/a local only. 6 pass branch, flag, demo export. 7 pass before.txt, after.txt, audit2.log, UI uses saved data.

Done checklist
1 pass 1440 and 2 pass 390, before and after PNGs. 3 pass key and shared save controls, ZIP, MP3, JSON, regression2.log. Paid jobs excluded. 4 pass signed out and two owners, ui.log. 5 pass empty1440.png and disposable account. 6 pass edges.log offline and double click, invalid inputs, back and refresh. Date input n/a.
7 pass server logs. 8 pass final browser runs, expected logged out 404. 9 pass build3.log, types-final.log, lint-final.log. 10 pass synthetic only in checks. 11 pass no app debug output added. 12 pass loopback only. 13 n/a release forbidden. 14 pass branch and before.dump. 15 pass 41 browser files, logs and branch scan. 16 n/a pictures held locally. 17 pass RESULT.md. 18 pass API-ACCESS.md and Settings. 19 pass RLS, access and key checks, no changes to signup, billing or webhooks.
