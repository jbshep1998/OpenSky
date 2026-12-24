# Changelog

## Unreleased
- **Browser page:** a page that opens any secure website, with an address box (a name opens the site, words make a
  DuckDuckGo search), bookmarks (a star to save, kept in `config/bookmarks.json` and included in backups), text size,
  **Keep open** and **Clear browsing data**. Add it from phone setup → Web pages → Add the web browser, with an optional
  PIN. It refuses the home network and the Pi itself, insecure connections, bad certificates, camera, microphone,
  location and notifications, downloads, the file picker and pop-up windows. Ads are allowed by default, because many
  sites refuse to show a page with ads blocked. A **Block ads** button on the start screen turns on blocking of ad
  domains (the StevenBlack hosts list, refreshed weekly). Protected video doesn't play. Guide: [docs/configure.md](docs/configure.md#browser-page-any-website-with-bookmarks).
- **Sports: the next game is always in sight.** The pill now shows your team's next game on days without one, and
  keeps it beside the score when today's game is live, final or postponed.
- **Cameras: the doorbell brings its camera up.** A camera with *Show this camera when the doorbell rings* on wakes the
  screen and shows the camera when someone rings, then goes back to what it was doing after 60 seconds untouched
  (including sleep). The doorbell system calls a ring address on the Pi (UniFi Protect: Alarm Manager → Webhook, or any
  system that can call a web address); it works on the home network only. Set up from phone setup → Cameras. Guide:
  [docs/configure.md](docs/configure.md#when-the-doorbell-rings).
- **Doorbell chime:** a ring now plays a "ding-dong" through the Pi's audio output (the Pi needs a speaker). Turn it off
  with **Play a chime** under the ring address in phone setup → Cameras, or `"ringSound": false` in `opensky.json`.
  The live camera view still has no sound.
- **Photos from Dropbox:** the slideshow can show the photos in the `Photos` folder of your Dropbox app folder, using
  the same connection as Dropbox backups. Choose it under phone setup → Photos → Dropbox. The Pi keeps screen-sized
  copies, so they keep showing without internet. Guide: [docs/configure.md](docs/configure.md#photos-from-dropbox).
- **Cameras:** a doorbell or another RTSP camera (UniFi Protect and others) as a page of its own, live when you open
  it. Add it from phone setup → Cameras → Add a camera, and test it there. It streams only while the page is open and
  pauses after 5 minutes without a touch; no sound or recording. Needs ffmpeg
  (`sudo apt install ffmpeg`). Guide: [docs/configure.md](docs/configure.md#cameras-doorbell-unifi-protect).
- **Back up to Dropbox:** the nightly backup can go to your own Dropbox instead of a USB stick or network folder.
  Set it up once from phone setup → Backup → Connect Dropbox (a free Dropbox app of your own, about 5 minutes); restore
  from there with Restore from Dropbox. Guide: [docs/dropbox-backup.md](docs/dropbox-backup.md). The Dropbox sign-in is
  never part of a backup.
- Fixed: on the setup page, the "Include passwords & keys" rows were drawn in the page header's place, cut off at the
  top left of a computer window.
- **Settings from a computer on the home network:** set a password under phone setup → Sign-in and access, then open the
  setup address from a Mac or PC on your Wi-Fi and sign in (the code on the screen still works; turn it off there).

## 2.5.0 — 2026-12-24
- **Choose the cards on Home's right side.** The right side of Home now has a top and a bottom card, each one of:
  **Lists**, **Photos**, **Chores** (today's chores for each person — tick them off right on Home), **Forecast** (the
  weather now with feels-like and wind, the next hours, and the coming days with highs, lows and the chance of rain),
  **Up next** (the next event with a countdown, and what comes after it), **Meals** (the week's meals) or **Off** (the
  other card takes the whole side). On the screen: Settings → Look & extras → *Home, right side* (works at once). On
  the phone: Extras. In opensky.json: `"home": { "cards": ["forecast", "upnext"] }`. Lists over Photos stays the
  default, so nothing changes until you pick. A card with nothing to show (no chores today, say) shows your photos.
- The weather now also fetches the next hours, the chance of rain, the wind and the feels-like temperature (Open-Meteo
  and OpenWeatherMap), for the Forecast card.

## 2.4.0 — 2026-12-23
- **Pick your public holidays** (#33): Settings on the screen and phone setup → Calendars list every country Nager.Date
  has (about 200, by name). On the phone you can also paste **a holiday calendar's link** (.ics or webcal://) instead.
- **Holidays as shaded days** (#33): a new *Holidays show as* setting. *Events* is the look so far; *Shaded days*
  tints the holiday's day and shows its name — on the month view, Home and the agenda — instead of an event. The
  countdown pill counts down to them either way. In opensky.json: `calendar.holidayStyle: "day"`.
- **Trash and recycling follow your holidays** (#33): outside the US (or with a holiday calendar link), pickups move a
  day after the holidays on your Holidays calendar, not the US federal ones. A new switch, *Holidays move pickups a day
  later* (Settings and phone setup → Extras), turns it off where pickups don't change on holidays.
- **Documentation website:** [cosmojm.github.io/OpenSky](https://cosmojm.github.io/OpenSky/) — the docs with a menu,
  search-friendly pages and a phone layout (thanks @chelming, #13 / #14). The phone setup's Google and Outlook guides
  link there.

## 2.3.0 — 2026-12-21
- **Scrolling works on touchscreens that act as a mouse.** Some touchscreens tell the Pi they're a mouse: sliders
  worked, but Settings (and every list) wouldn't scroll with a finger. A drag now scrolls whatever is under it —
  Settings, Lists, the agenda, Food, popups — following the finger and coasting on after a flick, and it doesn't
  count as a tap on the button it started on. Sliders, text boxes and web pages work as before. Real touchscreens
  aren't affected: their swipes are still scrolled by the browser itself. No setting needed (to turn it off:
  `"screen": { "dragToScroll": false }` in opensky.json).

## 2.2.0 — 2026-12-21
- **Past events: Faded, Greyed out or Hidden** (#31): one setting for events that are over, everywhere they show —
  the month view, the agenda and Home. *Faded* is the look so far. *Greyed out* also greys the days already gone on
  the month view, so today stands out. *Hidden* leaves finished events out. On the screen: Settings → Look & extras
  → Past events (works at once). On the phone: Calendars → Past events. In opensky.json: `calendar.pastEvents`.
- Dark look: the game-day pill's team and time were hard to read (dark text on the dark pill).

## 2.1.0 — 2026-12-20
- **Recycling and yard waste, set like the trash day** (#30): Settings and phone setup → Extras now have Recycling
  (with the trash, its own day, every week or every other week, or none) and Yard waste (the trash day, the day after,
  or its own day; every week or every other week; which months). Holidays move them a day, like the trash.
- **Glass and cardboard weeks** (#30): when glass and cardboard / tins / plastic take turns, Home shows a bottle on
  glass weeks and a box on the others. Pickup calendars that say "glass" or "cardboard" get the same icons.
- **The keyboard in web pages** (#32): tapping a text box in a web page on the screen (Home Assistant's search, a
  login…) brings up the on-screen keyboard, which types into the page like a real one. Also a Keyboard button next to
  Back and Reload. Checked against a real Home Assistant.

## 2.0.1 — 2026-12-15
- **Food: clearer messages when places can't be loaded.** A busy or down OpenStreetMap server (e.g. "answered 502")
  now says so in plain words: nothing is wrong with your setup, and when OpenSky will try again by itself. It also
  tries the other public OpenStreetMap servers first, and has a *Try again* button. No internet says so. Something to
  fill in (your town, a Google key) shows *Food needs setting up* with a **Set up from your phone** button.
- Food: after switching provider or town, a failed load no longer shows the old list from before.

## 2.0.0 — 2026-12-15
**What's new in 2.0, in short:** OpenSky is now a full family hub. Give everyone their own color and circle at the
top, hand out chores with stars and rewards, plan the week's meals (ingredients go on the grocery list in one tap),
find somewhere to eat nearby, read the calendar as an agenda, let the screen become a photo frame when nobody's using
it, and switch to a dark look at night, in five languages. Your settings, calendars and lists carry over:
`opensky update`. The new pages are off until you turn them on (phone setup → Chores / Meals / Food).

- **Agenda view** (#5): the Calendar page has a *Month | Agenda* switch. The agenda lists every event from today on,
  grouped by day; it scrolls with a finger, an event spanning days shows on each of them, and a tap opens it.
  Phone setup → Calendars → "Calendar page opens on" chooses the view it starts with.
- **Profiles** (#15, thanks @chelming): add the family's people (name, color, optional photo) in phone setup and
  say who each calendar and list is for. The top bar shows a circle per person; a tap shows only their calendars and
  lists (Home, month, agenda), a second tap shows everyone again, and so does the auto-return.
- **Chores:** a Chores page with a column per person: today's chores to tick off with a tap, stars, a weekly reward
  goal with a celebration, chores for anyone ("who did it?"), daily / some days / once a week, morning / afternoon /
  evening, and other days. Add and change them on the screen or in phone setup → Chores.
- **Meal plan:** a Meals page with the week's dinners (and breakfast / lunch / snack if you like): type a meal or
  tap a saved one, keep meals with their ingredients, put the ingredients on a list in one tap (what's already there is
  skipped), move a meal to another day. Each day's dinner shows on Home.
- **Food page** (from the reference build, rebuilt for anyone): places to eat near home from OpenStreetMap (free, no
  key) or Google Places (your own key): open now, takeout / delivery, cuisine, favorites, "We chose this!", notes,
  "Surprise me", and a QR code for directions.
- **Outlook / Microsoft 365 calendars with editing (advanced):** sign in with a code from phone setup (Calendars →
  Add a calendar → Outlook), then add, edit and delete events from the screen like Google and iCloud calendars. It
  needs your own free app registration with Microsoft (docs/outlook-calendar.md; a personal account first needs a free
  Azure sign-up). Just want to *see* an Outlook calendar? Its published ICS link still works with no setup.
- **Dark look:** Settings → Look → Light / Dark / Automatic (dark from sunset to sunrise). Every page and popup is
  checked for readable text in both looks (tools/scenarios/dark.js).
- **Easier to read:** filled buttons use the full accent color (white text on light peach was hard to read), grey
  text is a little darker, list badges and the list popup's Add button use the list's deeper shade.
- **Languages:** the screen and the phone setup page in Spanish, French, German and Portuguese (Brazil) (phone setup
  → Family → Language). Dates and times follow the language too; what the family types is never translated. The
  translations are new: if something reads oddly in your language, a fix to `lib/i18n/table.js` is very welcome.
- **Accents on the on-screen keyboard:** hold a letter for á, é, ñ, ç, ü, ß and the rest (as on a phone).
- **Chores on Home:** today's tile shows how many chores are left (per person in their color, or a total when
  several people have some), and a check when they're all done. Phone setup → Chores → *Chores on Home*.
- **Food with Google Places** was checked against the real service: places are sorted into the right kind (pastry
  shops are desserts, pubs and breweries are bars) and show their cuisines.
- **Photo frame mode:** after 10 minutes without a touch (Settings → Photo frame after), the screen shows your photos
  full screen with the time, date, weather and what's next. A touch goes back; it never starts while a timer runs or
  something is open.

## 1.1.2 — 2026-12-13
- **Smoother scrolling in popups** (#27, thanks @rfahlen): Settings, the list popups, the event editor and phone
  setup dim the screen behind them instead of blurring it. The blur was redrawn on every frame while scrolling,
  which made Settings stutter on a Raspberry Pi.
- **Highs and lows on Home** (#25, thanks @will-priest): phone setup → Extras → Forecast on Home → *High and low*
  shows each day's low next to its high. Or `"weather": { "showLow": true }` in opensky.json.

## 1.1.1 — 2026-12-13
- **Dropdowns and date/time pickers work with a finger.** On a touchscreen, the lists that open from a dropdown
  couldn't be dragged to scroll, so some choices needed a keyboard. The event editor's date, time and calendar
  choices and the Settings dropdowns now open OpenSky's own pickers: a list you can drag, a month to tap for dates,
  and hour/minute buttons for times.

## 1.1.0 — 2026-12-01
- **Add photos to the slideshow from your phone** (#22, thanks @chelming): in phone setup → Photos, tap *Add photos
  from this phone* and pick one or many (JPEG, PNG or WebP, up to 40 MB each). Tap a photo there to delete it; it asks
  first. Only a paired phone can do this, nothing is ever overwritten, and it stops before the Pi's storage fills up.
  Added and deleted photos count from the slideshow's next picture on.

## 1.0.5 — 2026-12-01
- **Busy days on Home show what's still to come.** A day with more events than fit used to show its first ones, even
  when they were over. Finished events now only fill the places left, and Home catches up within a minute when one
  ends. (#6)
- Month view: the badge on a full day says "+4 more" instead of just "4" (#8, thanks @chelming), and the events it
  counts no longer show through in a half-cut extra row.
- Phone setup shows the Home Assistant address as you type it and after saving (#18, thanks @chelming). The token
  stays hidden, and so does an address that has a login or a key in it.
- The screen says "Tap Finish", like the phone's button (#9), and an empty Lists page points to phone setup instead of
  a settings file (#16). Thanks @chelming.
- Google Calendar setup: clearer steps, with the Branding page Google asks for before publishing (#11, thanks
  @chelming).
- A password or key changed twice in quick succession could leave the older one in use; the newest is now always used.

## 1.0.4 — 2026-10-27
- **Phone setup: any color for a calendar or a list** — besides the palette chips, the phone's color picker or a
  typed color code (like #8cbfc4), the same as for the accent color.
- A list's Add / Edit popup uses the list's color code too (it stayed blue).

## 1.0.3 — 2026-10-27
- **Calendar and list colors can be color codes too**, like `"color": "#8cbfc4"` (or `#8cf`, any case) — for a
  calendar, a keyword rule or a list. Events get a solid bar in that color on a pale background of it, on Home and in
  the month view. Before, only palette names worked there and a code fell back to an automatic color. Reported by a user.

## 1.0.2 — 2026-10-25
- **Accent color: any color, not just the palette.** Type a color code (#rrggbb or #rgb) in Settings on the screen
  (with a live preview), or pick any color with the phone's color picker in phone setup. A color too light for the
  white button text gets a warning. Codes are checked when saved and when read back; `look.accent` in opensky.json
  accepts them too.
- American spelling throughout: "color".

## 1.0.1 — 2026-10-24
- **Touchscreens: a popup's Add / Save button works when tapped.** On touchscreens that act like a mouse, pressing it
  took the focus off the text box, so the on-screen keyboard closed and the popup slid down under the finger before it
  was lifted — the tap was lost and the popup closed (Return worked). Reported by a user.
- A popup only closes on a tap outside it when the press also started outside it.

## 1.0.0 — 2026-10-23
The first public version: a friendly family wall calendar for a Raspberry Pi touchscreen, built on MagicMirror².

**On the screen**
- **Home**: the week ahead with everyone's events in their colors, daily weather, trash/recycling/yard-waste icons,
  your lists (check off with Undo) and a photo slideshow.
- **Calendar**: month view; tap a day or event to see, add, edit or delete events.
- **Lists**: every list side by side. **Timer**: kitchen timers with a chime. **Word game**: a daily family puzzle
  (the New York Times' daily word by default, OpenSky's own words as backup or by choice).
- **Your own web pages as pages** (Home Assistant dashboards, cameras, school portals…): add them from Settings or
  the phone with a name, an address and an icon; optionally locked with a PIN.
- **Add-on — Music** (`opensky addon music`): the screen becomes an AirPlay and a Spotify Connect speaker, and a Music
  page shows what's playing (cover, song, progress) with previous / play-pause / next and the volume. The same page is
  a **remote for your other speakers** (Sonos, HomePod, Echo, Google…) through Home Assistant. See docs/music.md.
- Header: family name, clock, weather, countdown to the next holiday or birthday, your team's game day.
- **Settings on the screen**: brightness (backlight, monitor over HDMI or picture dimming), evening dim, sleep at
  night, how Sleep turns your screen off (with a Test button and wake on touch), volume, pages, accent color,
  backups, update / restart / shut down.
- On-screen keyboard; returns to Home after a few quiet minutes (touches inside web pages count, too).
- Fits any screen: the layout scales to 720p, 768p, 1080p or 4K screens (`look.scale` to adjust).
- A small notice on Home when a calendar keeps failing (wrong link, expired password), with where to fix it.

**Connects to**
- Calendars: on the screen (no account), any calendar link (Google, Outlook, iCloud, school…), iCloud / Fastmail /
  Nextcloud with editing (CalDAV), Google Calendar with editing, public holidays for about 200 countries.
- Lists: on the screen (no account), Todoist, Home Assistant to-do lists.
- Photos: a folder, a USB stick, or Immich. Weather: Open-Meteo (no key) or OpenWeatherMap.
- Trash days: your pickup day, city presets, or your city's pickup calendar link.

**Setting up and keeping it running**
- One-command installer for Raspberry Pi OS; starts by itself at power-on.
- **Set up from your phone**: scan a QR code, type the code from the screen, add calendars, lists and photos. The
  installer keeps the Pi's Wi-Fi awake so your phone can always reach it.
- Backups: download / restore from the phone, and automatic nightly backups to a USB stick or network folder.
- Updates install the newest **release** (testers can follow `main`); a version that doesn't start is rolled back by
  itself; `opensky rollback`, `opensky backup`.
- Passwords and keys stay in one private file on the Pi; they never reach the screen, the network or the logs.
