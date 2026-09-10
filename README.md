# Paste to Calendar

A Chrome extension. Paste an email or schedule, check what it read, send it to Google Calendar in your own time zone.

It was built and tested against text like this:

```
August 3: Engineering Related Majors
* August 4: Finance & Business Operations Related Majors
* August 5: Computer Science Related Majors
* August 6: Engineering Related Majors

The first session of the day will be at 12 pm ET/11 am CT/10 am MT/9 am PT.
Evening sessions are at 8 pm ET/7 pm CT/6 pm MT/5 pm PT. We look forward to
seeing you online August 3-6, 2026. Please note the participation link will
be sent with a reminder on July 30th.
```

which becomes eight events — four dates × two sessions — at 12:00 PM and 8:00 PM Eastern, each carrying the surrounding note as its description.

---

## Install

1. Clone the repo somewhere you won't move it. The folder path determines the extension's ID, and the ID matters later for Google sign-in — moving the folder afterwards changes the ID and breaks it.

   ```
   git clone https://github.com/leshoya/paste-to-calendar.git
   ```
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the cloned folder — the one with `manifest.json` at its top level.
5. Pin the extension so its icon sits in the toolbar.

## First run

Open the extension, click **Settings**, and set **Show times in** to `America/New_York`. That's the only required step. Everything else has a working default.

Then paste your text into the popup and click **Read events**. You'll get a row per event showing the converted time in large mono type, with the original time underneath it when a conversion happened. Click **Edit** on any row to change the date, times, location, link, or details. Untick anything you don't want.

You can also select text on any web page, right-click, and choose **Add selected text to Calendar**.

## Three ways out

The buttons along the bottom, easiest first:

**Download .ics** — no setup at all. Saves one file with every selected event. In Google Calendar go to Settings → Import & export → Import, pick the file, choose a calendar. This is the most reliable route and the one to use if anything else gives you trouble.

**Open in Google** — no setup. Opens one prefilled Google Calendar tab per event; you press Save in each. Fine for two or three events, tedious for eight.

**Add to Google Calendar** — one click, events land directly on your calendar. Needs the ten-minute Google setup below, once.

## Optional: direct Google Calendar access

Google requires that any extension writing to your calendar use OAuth credentials that you own. There's no way around it.

**You have to supply your own Client ID.** This repo ships a placeholder, not a working credential: `manifest.json` carries `PASTE_YOUR_CLIENT_ID_HERE.apps.googleusercontent.com`, and **Add to Google Calendar** will fail until you replace it in step 5 below. Nothing is shared and a fork inherits nothing — the ID you create belongs to your own Google Cloud project. Keep it in your local copy and don't commit it back.

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create a project.
2. **APIs & Services → Library**, search for **Google Calendar API**, click **Enable**.
3. Go to **APIs & Services → Google Auth Platform**. What used to be a single consent-screen wizard is now four tabs — **Branding**, **Audience**, **Data Access**, **Clients** — which you visit in any order rather than stepping through in sequence.
   - **Branding** — app name and support email.
   - **Audience** — set the user type to **External**, then add the Gmail address you'll actually sign in with under **Test users**. Skipping this is what makes sign-in fail.
   - **Data Access** — **Add or remove scopes**, filter for `calendar.events`, tick it, **Update**, then **Save**.
4. **Clients → + Create client**. Application type: **Chrome Extension**. For the Item ID, paste the 32-character lowercase extension ID from `chrome://extensions` — it sits under the extension's name once Developer mode is on. The older path, **APIs & Services → Credentials → Create credentials → OAuth client ID**, still works and reaches the same place.
5. Copy the generated Client ID. Open `manifest.json` in this folder and replace the whole `PASTE_YOUR_CLIENT_ID_HERE.apps.googleusercontent.com` string with it. Paste exactly what Google shows you — the value already ends in `.apps.googleusercontent.com`, so don't append a second one. A correct ID runs about 72 characters and contains that suffix once; doubling it is the easiest way to end up staring at an invalid-client error.
6. Back on `chrome://extensions`, click the reload arrow on the extension.
7. In the extension's Settings, click **Connect and load my calendars**, approve the Google prompt, pick which calendar to write to, and Save.

If **Google Auth Platform** isn't in the sidebar, click **View all products** and look under **Management**, or check that the right project is selected in the picker at the top. The console's search bar works too — type "Clients" or "Audience".

While the project's publishing status is **Testing**, a test user's authorization expires seven days after consent, so you'd re-approve the Google prompt roughly once a week. **Publish app** on the **Audience** tab avoids that; for personal use it costs you one "unverified app" warning, which you click through via **Advanced → Go to app**, and the grant stops expiring.

None of this setup is needed for **Download .ics**.

## Updating events you've already added

Paste the corrected email and press **Add to Google Calendar** again. Every event this extension creates carries a hidden tag, so it finds the ones it made earlier and edits those in place instead of leaving a second copy behind.

That covers the usual corrections:

- **The Zoom link arrives later** — re-paste the email now that it has the link. The events already on your calendar pick up the link, location and details.
- **A session moves to another date or time** — the existing event moves. It isn't duplicated, even though the date it was filed under has changed.
- **The room or location changes** — same thing.

Matching is by event title. Several dates sharing one title is fine — the four "Engineering Related Majors" sessions in a week don't get confused with each other, because same-date matches are settled first and any leftovers are paired up in date order. A title that has *changed*, though, reads as a different event and gets added fresh.

A session that vanishes from the pasted text is **never deleted for you**. It's reported instead — *"Added earlier, not in this text: Aug 4 · Finance & Business Operations"* — with a **Remove from calendar** button beside it. Nothing is deleted unless you click that. Events outside the span of dates your text covers are left alone entirely.

Updating only applies to **Add to Google Calendar**. **Download .ics** always writes a fresh file.

## What the reader understands

Dates, one event per line, with a title after a colon or dash:

```
August 3: Engineering info session
* Aug 4 — Finance & Business Operations
Mon, September 9, 2026: Intro call
9/15: Career fair
January 5-7: Onboarding week          (expands to three events)
March 3 & 5: Office hours             (expands to two)
```

Times, either on the line or stated once for the whole list:

```
Sept 15: Career fair, 10 am - 4 pm ET
Oct 1 - Design review (12-1 pm ET)
The first session of the day will be at 12 pm ET. Evening sessions are at 8 pm ET.
```

Dates said relative to the day you're reading, resolved against today in your own zone:

```
Tomorrow at 9am: Standup
Tonight: Dinner 7:30pm
Next Monday at 10am: 1:1 with Sam
Monday: Standup 9am                   (the next Monday coming)
Wed - Fri: Offsite                    (expands to three events)
dinner w/ mum tomorrow 7pm            (the date can sit mid-line)
```

`this Friday` is the next one, today included. `next Friday` is the Friday of the following week, so saying it on a Wednesday doesn't mean the day after tomorrow. Anything read this way is flagged in the warnings with the date it took as today.

Repeats, expanded into real events you can untick one by one:

```
Team sync every Tuesday at 10am starting Sep 8 through Sep 29
Standup every weekday at 9:15am until Oct 2
Yoga on Mondays and Wednesdays at 6pm, Sep 7 - Oct 30
Retro every other Friday at 2pm starting Sep 11 for 6 occurrences
```

A repeat that never says when to stop gets its first eight, and says so. Bounds are read from `starting`/`from`, `through`/`until`, `for N weeks`, or a date range on the end of the line.

How long something runs, when the text says that instead of an end time:

```
Sep 10: Coffee chat 11am for 30 minutes
Sep 10: Workshop 1pm (1.5 hours)
Duration: 45 minutes                  (on its own line, for the whole paste)
```

The labelled blocks that invites, confirmations and itineraries are built out of:

```
Sprint planning                       Flight AA123
Date: Tuesday, September 8            Departs: Sep 12, 8:15 AM  Newark (EWR)
Time: 3:00 PM - 4:00 PM ET            Arrives: Sep 12, 9:40 AM  Boston (BOS)
Location: Room 2B
```

`Starts:`/`Ends:` and `Departs:`/`Arrives:` are two halves of one event, not two events — the second becomes the first one's end time, and whatever else is on the line becomes the location. `Deadline:`, `Due:` and `Check-in:` name the event when the line leaves no other title.

Prose, but only when it's announcing something rather than recalling it:

```
Your appointment is scheduled for Monday, September 14 at 2:30 PM.
The interview will be held on October 6 at 11:00 AM in Room 4.
```

Time zones are read from `ET EST EDT CT MT PT AKT HST UTC GMT BST CET IST JST AEST` and friends, from names written out in full the way Zoom and Outlook write them — `Eastern Time (US and Canada)`, `India Standard Time` — and from plain offsets, `15:00 UTC+2` or `09:00 (GMT-04:00)`. When one time is written several ways — `12 pm ET/11 am CT/10 am MT/9 am PT` — it's treated as one event, not four.

Also picked up: Zoom, Meet, Teams and Webex links; a line starting with `Location:`; the year, taken from anywhere in the text. Text copied out of an HTML email keeps its entities — `&nbsp;`, `&amp;`, `&ndash;` — and those are decoded before anything else looks at them.

Deliberately ignored: dates buried in a sentence that is recounting rather than announcing — the "July 30th" reminder note above, or "we met every Tuesday last quarter". Mail headers (`From:`, `Sent:`, `To:`) and the `On … wrote:` line above a quoted reply are dropped outright, dates and all.

What it doesn't do: day-first numeric dates (`3/8` reads as March 8, not 8 March — spell the month out and it's unambiguous), or repeats that aren't weekly, every-other-weekly, or daily.

## Optional: Claude for messy text

If you paste something the built-in reader can't follow, you can add an Anthropic API key in Settings and tick **Use Claude for messy text** in the popup. The key is stored on your machine and sent only to `api.anthropic.com`. Calls are billed to your account. Get a key at [console.anthropic.com](https://console.anthropic.com/settings/keys); current model names are at [docs.claude.com](https://docs.claude.com/en/docs/about-claude/models/overview).

This is genuinely optional. The built-in reader is free, instant, offline, and handles the formats above.

## Privacy

Pasted text stays in the browser. Nothing is sent anywhere unless you click **Add to Google Calendar** (goes to Google) or turn on Claude parsing (goes to Anthropic). Settings live in Chrome's own storage; the API key is stored locally and never synced.

## If something goes wrong

**"No dated lines found"** — each event needs its own line beginning with a date, then a colon or dash, then a title.

**Times are off by an hour** — check **Show times in** under Settings, and whether the source text names a zone at all. When it doesn't, the reader assumes your zone; you can change that under "When no zone is written."

**Google sign-in fails** — most often the Client ID in `manifest.json` is still the placeholder, or the extension ID in Google Cloud doesn't match the one at `chrome://extensions` (this happens if you move the folder). Reload the extension after any manifest edit. Meanwhile, **Download .ics** works regardless.

**Everything came through as all-day** — no times were found. Add them on any row with **Edit**, or put a time on the date line.

## Files

| | |
|---|---|
| `parser.js` | Reads dates, times, zones, links and details out of the text |
| `tz.js` | Time zone conversion, built on `Intl` — no dependencies |
| `ics.js` | `.ics` file and Google Calendar link builders |
| `background.js` | Google OAuth, Calendar API writes, right-click menu |
| `popup.js` / `popup.html` / `popup.css` | The review screen |
| `options.js` / `options.html` | Settings |
| `tests/` | Three suites over `parser.js`, run with `npm test` (no dependencies, just Node) |

`tests/parser.test.mjs` covers the separator, date and time shapes; `tests/formats.test.mjs` the way calendars, listings and phones lay them out; `tests/emails.test.mjs` what arrives in a mailbox — HTML mail, labelled invite blocks, itineraries, repeats and relative dates. Every suite also asserts the things that must *not* become events.
