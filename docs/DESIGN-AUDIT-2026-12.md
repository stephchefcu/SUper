# Design audit, December 2026

The target is the October ruby design: the "SUper Screens" artifact, Redesign view. Ruby #9B111E is the
only accent, on white. Titles are in Unbounded; text and section headings are in Inter. It is light
only (dark mode removed in #89). Checked in the code (colours, fonts, radii, headings, switches) and
in the browser on the emulators. The browser pass covered Home, Events, an event page, Clubs, a club
page, Community, Network, Profile, Notifications, Settings and sign-in, at laptop size (1280×800) and
on a phone (375×812).

## Fixed in this pass

| # | Finding | Fix |
|---|---|---|
| 1 | **Home was cramped on ordinary laptops.** At 1280 px wide, Home switched to three columns next to the sidebar, leaving the middle one 356 px wide. "Getting started" wrapped one word per line, and event titles were cut to "Robot Build Ni…". | Three columns start at 1536 px. Below that, Home has two columns (main + "Your clubs"), as in the reference. |
| 2 | **An event you organize had an empty right column.** The registering panel isn't shown to organizers, but its 320 px column was still reserved. The page squeezed into 592 px and the organizer buttons wrapped onto two lines. | Without the panel, the page is one readable column (up to 768 px). The organizer buttons fit on one line. |
| 3 | **Switches showed the chosen option in two different ways.** Club tabs and Network's Find people / Contacts showed it in ruby. Events, Search, Notifications, Attendees, the event wizard and Budgets showed it in black. The reference uses black on white. | Both shared components (`Tabs`, `Segmented`) use black, so every switch looks the same. |
| 4 | **The phone bar and the sidebar listed sections in different orders.** Sidebar: Home, Events, Clubs, Community, Network. Phone: Home, Events, Feed, Network, Clubs. | The phone bar follows the sidebar order. |
| 5 | **Account notice pages had plain titles.** "Account suspended", "Account scheduled for deletion" and "New terms" used plain bold Inter. Every other page title is in Unbounded. | They use the page title font. |

## Consistent, no change needed

- **Colour.** Every colour comes from the theme, apart from deliberate exceptions:
  - category colours on covers and tags;
  - Google and Telegram brand colours on sign-in;
  - ruby text on white buttons inside ruby blocks;
  - the printable certificate.
- **Fonts.** Page titles go through `PageHeader` or `TITLE_FONT`. Section headings (52 of them)
  are all `text-lg font-bold tracking-tight`.
- **Radius scale.** Controls are `rounded-xl`, cards `rounded-2xl`, large panels and dialogs
  `rounded-3xl`. The `rounded-lg` and `rounded-md` uses are inner pieces: switch options, menu rows,
  skeleton lines and the Esc key hint.
- **Events.** The featured ruby band, covers with the big category word, date blocks and the
  ticket match the reference.
- **Small text.** The 10 px sizes are the uppercase month on date blocks and the phone bar labels,
  as in the reference.

## Decided and done

The audit left seven questions open; all seven were then done.

| # | Question | What changed |
|---|---|---|
| 6 | **Selected filter chips were ruby; the reference has them black.** Clubs had two rows of ruby-filled chips, the heaviest use of ruby in the app. | Selected chips are black everywhere (Events, Clubs, Network, Profile, Admin, the event wizard, club settings and budgets). Ruby is left for actions, the active page and links. |
| 7 | **Too many filter rows on Events (phone).** The filters took a whole screen before the first event. | On phones, the quick filters fold behind a "Filters" chip next to the place picker (it shows how many are on). Laptops are unchanged. |
| 8 | **Organizer buttons wrapped onto three rows on a phone.** | On phones, Share, Edit and Insights move into the "…" menu. Check in and Attendees stay on one row with "…". |
| 9 | **Page widths differed.** Notifications, Profile and Settings were centred, so the title jumped sideways between pages. | Pages keep their own widths but all line up on the left, so titles start at the same place on every page. Door, welcome and certificate pages stay centred. |
| 10 | **"Leave club" was ruby text** next to the ruby "Manage club" button. | It is grey and turns red on hover. Leaving now asks first ("Leave Robotics Club?"); red is only in that dialog. |
| 11 | **"Feed" vs "Community".** | The phone bar says "Community", like the sidebar and the page title. Bar slots now size to their labels, so the longest names fit in English, Russian and Uzbek, down to 320 px wide phones. |
| 12 | **Profile showed "Edit profile" twice**, a header button and a tab. | The tab is gone. The header button opens editing, with a Close button to go back. |
