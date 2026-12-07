# FSM daily pull robot

Every morning at 7:45 Dhaka time (done by about 8:00) this robot signs in to the Railway Back Office, runs the
portal's Super Pull, and publishes the result to the FSM portal.

- Run it now from the phone: GitHub app → this repository → **Actions** → **Daily pull** → **Run workflow**.
- Secrets (Settings → Secrets and variables → Actions): `BO_USERNAME`, `BO_PASSWORD`.
- The portal accepts this robot only through GitHub's signed token for this repository's
  `main` branch, so no portal key is stored here. The pull code is loaded from the signed-in
  portal at run time, and the public logs show only steps, dates and counts.
- If something breaks, GitHub emails the repository owner, and the run page shows a data-health table.
