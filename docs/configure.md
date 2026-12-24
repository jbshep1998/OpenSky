# Setting up OpenSky

**The easy way: set it up from your phone.** On the screen tap **Settings → Set up from your phone** (the very first
start offers it by itself). Scan the QR code with your phone's camera — or open the address it shows — and type the
6-digit code. You can add calendars (Google, Outlook, iCloud…), lists, photos, pages, web pages, trash day, your team,
then tap **Save** and **Finish**; the screen restarts with your settings. Your phone must be on the same Wi-Fi.
Passwords and links you type there go straight into `secrets.json`; the phone can replace them but never read them back.
The setup page only exists while the code is on the screen (it closes by itself after 30 quiet minutes).

**Using settings from a Mac or other computer.** Setting up from a computer is easier than from a phone, but the
phone is still how you start. Open **Set up from your phone** on the screen once, pair it with the code, then go to
**Sign-in and access** and set a password. After that, on a Mac or PC on the same home network, open the address the
page shows (for example `http://192.168.1.20:8090`) and sign in with the password. Bookmark the address. Some
things to know:

- It works **only on your home network**. The password is refused from anywhere else, and the connection is **not
  encrypted**, so don't reuse an important password here.
- The settings page stays available while the screen runs, even after the code has gone off the screen.
- **Forgot the password?** Open setup on the screen, pair with the code shown there, and set a new one under
  **Sign-in and access**.
- To **turn it off**, pair with the code and tap **Turn off** under **Sign-in and access**. Every computer that was
  signed in stops working at once.

Everything below can also be edited by hand — the phone page writes these same files.

**Day-to-day things are on the screen itself:** tap **Settings** at the bottom left for brightness, evening dimming,
the night-time sleep schedule, volume, restart / update / shut down. Those choices are saved in `config/device.json`.

Everything else is in two files in `~/OpenSky/config/`:

| File | What's in it | Open it with |
|---|---|---|
| `opensky.json` | your **settings**: family name, town, calendars, lists, photos, pages… | `opensky edit` |
| `secrets.json` | **passwords and keys**: private calendar links, iCloud password, Todoist token, Immich key | `opensky secrets` |

`secrets.json` is read only by the Pi itself. It is never sent to the screen or to other devices on your network, so private things belong there and nowhere else.

After changing either file, run **`opensky restart`**. If the screen doesn't come back, run **`opensky check`**. It tells you about a missing comma or quote.

> **The file format (JSON), in 20 seconds:**
> - Text goes in "double quotes".
> - Items in a list are separated by commas, with **no comma after the last one**.
> - `{ }` holds named settings; `[ ]` holds a list.
> - Keys starting with `_` are notes and are ignored.

---

## Family and place
```json
"family":   { "name": "The Smiths" },
"location": { "name": "Boston, MA", "latitude": 42.3601, "longitude": -71.0589 },
"locale":   { "language": "en", "locale": "en-US", "timeFormat": 12, "units": "imperial", "firstDayOfWeek": 0 }
```
- `family.name`: shown at the top left. Its first letter (ignoring "The") is the Home button's badge.
- `location`: used for the weather. The installer fills it in. To find the numbers yourself, search for your town on
  <https://open-meteo.com/en/docs> and copy the latitude and longitude.
- `locale.timeFormat`: `12` (3:00 PM) or `24` (15:00).
- `locale.units`: `"imperial"` (°F) or `"metric"` (°C).
- `locale.firstDayOfWeek`: `0` = Sunday, `1` = Monday (month view).
- `locale.locale`: how dates are written (`"en-US"`, `"en-GB"`…) — on the screen and in date boxes.
- The **time zone** comes from the Pi itself. To change it: `sudo raspi-config nonint do_change_timezone America/Chicago` (use your zone).

## Language
```json
"locale": { "language": "es", "locale": "es-ES" }
```
The screen and the phone setup page speak **English, Spanish (`es`), French (`fr`), German (`de`) or Portuguese
(`pt`)**. Dates and times follow `locale` (e.g. `es-MX`, `fr-CA`, `de-AT`, `pt-PT`). Phone setup → Family → Language
sets both. What the family types (event titles, list items, names) is never translated.

## Accent color and size
```json
"look": { "accent": "teal", "scale": "auto" }
```
`scale`: OpenSky is laid out for a 1920×1080 screen and is scaled to fit yours (`"auto"`): a 1280×720 screen shows
the same layout at two-thirds size, a 4K screen at double size. Want it bigger or smaller? Use a number, e.g. `1.2`.

**Touchscreens that act as a mouse:** some touchscreens tell the Pi they're a mouse. OpenSky scrolls for a drag
from those too (Settings, Lists, the agenda, Food, any list), with no setting needed: a real touchscreen is left to
the browser exactly as before. To turn it off: `"screen": { "dragToScroll": false }`.

`accent`: the color of buttons, highlights and the active page: any palette color name (see Calendars) or any
color as a code, `"#rrggbb"` (or the short `"#rgb"`), e.g. `"#3b82f6"` or your team's color. Leave it out for the
default peach. Pick it on the screen (Settings → Look & extras: a chip, or type a code under "Or a color code") or on
the phone (Extras: a chip, the color picker, or a code). A very light color gets a warning: the text on buttons is
white.


**Light or dark:** `"look": { "theme": "dark" }` (or `"auto"`: dark from sunset to sunrise at your town, worked out
on the Pi — no internet needed). Also on the screen (Settings → Look, works at once) and in phone setup → Extras.
## Pages
```json
"pages": ["home", "calendar", "lists", "timer"]
```
These are the buttons on the left, in this order. The first one is where the screen returns after a few idle minutes.

| Page | What it is |
|---|---|
| `home` | the week ahead, and two cards on the right (your lists and photos, or others — below) |
| `calendar` | month view (two weeks / one week from its toolbar), tap a day or event to see or edit it |
| `lists` | every list side by side, each one scrolls (Home shows the first three) |
| `chores` | chores for each person with stars and rewards — see *Chores* below |
| `meals` | the week's meals — see *Meals* below |
| `food` | places to eat near home — see *Food* below |
| `wordgame` | a daily five-letter word puzzle for the whole family (one shared board a day, family stats) |
| `timer` | kitchen timers with a chime |
| `music` | **add-on**: what's playing on the screen's speakers, with play / pause / skip and the volume — see [Music add-on](music.md) |

You can also add your own **web pages** as pages (next section).

**Home's right side** has two cards, a top and a bottom one. By default it's your **Lists** over your **Photos**; pick
others on the screen (Settings → Look & extras → *Home, right side*) or on the phone (Extras):
```json
"home": { "cards": ["forecast", "upnext"] }
```
| Card | What it shows |
|---|---|
| `lists` | the first three lists, with *Add item* and a tap to tick off (the default top card) |
| `photos` | the photo slideshow (the default bottom card) |
| `chores` | today's chores for each person — tap one to tick it off (a chore for anyone asks who did it). Needs the Chores page |
| `forecast` | the weather now (feels like, wind), the next hours and the coming days, with the chance of rain |
| `upnext` | the next event with a countdown ("In 25 min"), and the ones after it |
| `meals` | the week's meals, today marked. Needs the Meals page |
| `off` | nothing: the other card takes the whole side |

A card with nothing to show — no lists, no chores today, no meals planned this week — shows your photos instead
(or, without photos, leaves the whole side to the other card).

**Word game:** a new puzzle every day at midnight — by default the same word as the New York Times' daily Wordle
(fetched by the Pi). If NYT can't be reached, OpenSky's own word for the day is used (the page says so) and NYT is
tried again until someone guesses. For OpenSky's own words only: `"wordgame": { "source": "opensky" }`.
A word you know is real but isn't accepted? Add it: `"wordgame": { "extraWords": ["emoji"] }`.

## Web pages on the screen (Smart Home, cameras…)
Any web page can be a page of its own — a Home Assistant dashboard, a camera, a school portal, a recipe site.
**Easiest:** Settings → Pages → **+ Add a web page** (or the phone page → Web pages): type a name and the address,
pick an icon, optionally lock it with a PIN, then **Restart now**. Edit or remove it the same way. By hand:
```json
"pages": ["home", "calendar", "lists", "smarthome", "timer"],
"embeds": {
  "smarthome": { "title": "Smart Home", "url": "http://homeassistant.local:8123/lovelace/0?kiosk", "zoom": 1 }
}
```
- The key (`smarthome` here) is what you put in `pages`. Lower-case letters, digits and `-`.
- `title` is the sidebar label; `icon` is one of `embed globe smarthome camera play music cart food school briefcase
  heart chart cloud car paw book`; `zoom` (e.g. `0.8`) fits more of a busy page.
- Log in once on the screen; the page remembers it like a browser does.
- **Typing:** tap any text box in the page (a Home Assistant search, a login) and the on-screen keyboard comes up and
  types into it like a real keyboard; Return works too. The page gets shorter so the box stays in sight.
- **Back**, **Keyboard** and **Reload** buttons sit in the bottom-right corner. The Keyboard button opens the
  keyboard by hand, for the rare page that doesn't say a box was tapped (tap the box first, then the button).
- **Private address or a PIN:** put them in `secrets.json`, not here (opensky.json can be read by devices on your Wi-Fi):
  ```json
  "embeds": { "money": { "url": "http://192.168.1.50:8080/", "pin": "4826" } }
  ```
  With a PIN, the page asks for it **every time** it's opened; leaving the page, the screen going to sleep or the
  auto-return to Home lock it again. Five wrong PINs in a row → a 30-second pause.

## Browser page (any website, with bookmarks)
A page for looking things up: recipes, a shop, a town's website. It has an address box, bookmarks and text size.
It opens secure websites only (see *What is blocked* below). Protected video, like some streaming services use, does not play.

**Easiest:** phone setup → **Web pages** → **Add the web browser**. Add a PIN if you want one, tap **Add**, then **Save** and **Finish**.
By hand:
```json
"pages": ["home", "calendar", "lists", "browser"],
"embeds": {
  "browser": { "title": "Browser", "icon": "globe", "browser": true, "keepOpenMinutes": 120 }
}
```
- `"browser": true` makes the page a browser. It has no address in `opensky.json`.
- `keepOpenMinutes` is how long **Keep open** lasts. The default is 120. The most is 720.
- **PIN (optional):** put it in `secrets.json`, 4 to 8 digits:
  ```json
  "embeds": { "browser": { "pin": "4826" } }
  ```
  With a PIN, the page asks for it every time it opens.

**Using the page**
- **Address box:** type an address or some words, then press Return. `allrecipes.com` opens that site. Words make a
  DuckDuckGo search. `http://` addresses open as `https://`.
- **Back**, **Forward** and **Reload** work as in a browser. Back with no earlier page goes to the bookmarks.
- **Home** (the bookmark icon) shows the bookmarks and closes the page.
- **Bookmarks:** tap the star to save the page you're on. The star fills in when the page is saved. Tap a bookmark to
  open it. Tap **×** to remove it. Bookmarks are kept in `config/bookmarks.json` (up to 200) and are included in backups.
- **A− / A+** change the text size, from 80% to 175%. The size goes back to normal when the screen returns to Home or sleeps.
- **Keep open** turns on for `keepOpenMinutes`. It turns off by itself after that time, and when the screen returns
  to Home or goes to sleep.
- **Clear browsing data** signs you out of websites and removes the browser's cookies, site data and cache. It does
  not remove bookmarks, and it does not touch the other pages.
- With a PIN, a lock button in the bar locks the page again.

**What is blocked**
- **Your home network:** this Pi, the router and anything else at home. This includes a link or a name that leads there.
  The page says so when it refuses one.
- **Insecure connections:** only https on port 443 opens. A site with no https doesn't open.
- **Bad certificates:** a site whose certificate doesn't check out doesn't open. Unlike the screen's other pages, this one checks.
- **Camera, microphone, location and notifications:** always refused.
- **Downloads and the file picker:** blocked. A website's "choose a file" button does nothing.
- **New windows and pop-ups:** not opened. A link meant for a new window opens in the same page, but only right after you tap it.
- **Other apps:** only web addresses open. Links to mail, phone and other apps don't.
- **Ads:** allowed by default. Many sites refuse to show a page with ads blocked.
  The start screen has a **Block ads: off** button. Tap it to turn blocking on (it then reads **Block ads: on**). Tap again to turn it off.
  When blocking is on, domains from the StevenBlack hosts list are blocked. The Pi downloads the list and checks again once a week.
  The copy is kept in `~/.cache/opensky/adblock-hosts.txt`. Until it's there, a short built-in list of ad domains is used.
  If the download fails, the last copy is kept.
- If these rules can't be set up, the page doesn't open.

**Limits**
- Protected video (Netflix-style) does not play.
- The browser is updated less often than Chrome. Don't use it for banking or email.

## Cameras (doorbell, UniFi Protect…)
A doorbell or another camera can be a page of its own, with a live picture when you open it.

**Easiest:** phone setup, or the same settings page on a computer → **Cameras** → **Add a camera**. Type a button label
(e.g. *Front Door*) and the camera's address, tap **Test the camera**, then **Add**. Save with **Finish** (on a computer
with a settings password: **Save and update screen**).

**UniFi Protect:**
1. Open the doorbell in Protect → **Settings** → **Share Livestream**.
2. Turn on **Enable Secure RTSPS Output**.
3. Pick **Medium** and copy the `rtsps://` address (port 7441).
4. Paste it as it is, including `?enableSrtp` at the end (OpenSky takes that off).

The menu names can differ between Protect versions.

- The address goes to the Protect console, not to the doorbell, so the Pi must be able to reach the console (with
  separate VLANs you may need a firewall rule). Turning the output off and on again makes a new address.
- Treat the address like a password: anyone who has it and can reach the console may be able to watch.
- *Medium* is suggested because the Pi converts the video itself. *High* works too, but uses more of the Pi.

**Any other RTSP camera:** use the address from its manual, usually something like
`rtsp://user:password@192.168.1.60:554/…`.

**The Pi needs ffmpeg:** `sudo apt install ffmpeg` (the installer offers it when a camera is set up).

The camera only streams while its page is open: leaving the page, the return to Home and the screen going to sleep
stop it, and after 5 minutes without a touch it pauses (**Keep watching** starts it again). The live view has no sound,
no talking back, no recording. (A ring can bring the camera up and play a chime, see below.)

### When the doorbell rings
The camera can come up on the screen by itself when someone rings.

1. Phone setup → **Cameras** → tap the camera (or **Add a camera**).
2. Turn on **Show this camera when the doorbell rings**. **Play a chime** is on too (see below; turn it off if you don't want the sound).
3. Copy the **Ring address** that appears.
4. Tap **Done** (or **Add**), then **Finish** (on a computer: **Save and update screen**).
5. In UniFi Protect: **Alarm Manager** → **Create Alarm** → activity **Ring** → your doorbell → action **Webhook** →
   **Custom Webhook** → paste the address (GET or POST both work) → **Test Alarm**.

The screen wakes and shows the camera. After 60 seconds with no touch it goes back to what it was doing, including
sleep. If someone touches the screen, the camera stays until you go Home as usual.

A ring also plays a "ding-dong" chime through the Pi's audio output, so the Pi needs a speaker (the monitor's over HDMI,
or a USB speaker). Its loudness follows `timer.chimeVolume` and the screen's Settings volume. The chime
is only for rings: the live camera view still has no sound. To ring silently, turn off **Play a chime** under the ring
address, or set `"ringSound": false` for the camera in `opensky.json`.

- **Home network only:** the address answers only calls from the home network. Treat it like a password.
- The doorbell system must be able to reach the Pi on port 8095 (with separate VLANs you may need a firewall rule).
- Give the Pi a fixed IP address: the ring address contains it. If the address changes, copy the new one.
- Any system that can call a web address works, not only UniFi Protect.

Phone setup saves these for you. By hand, in `opensky.json`:
```json
"cameras": { "front-door": { "title": "Front Door", "ring": true, "ringSeconds": 60 } },
"doorbell": { "port": 8095 }
```
`ringSeconds` (default 60), `ringSound` (default on; `false` turns the chime off) and `doorbell.port` (default 8095) are optional. The token goes in `secrets.json`:
```json
"cameras": { "front-door": { "ringToken": "…" } }
```
The token is 24 to 64 letters, digits, `_` or `-`.

**By hand,** in `opensky.json`:
```json
"pages": ["home", "calendar", "lists", "front-door", "timer"],
"cameras": { "front-door": { "title": "Front Door" } }
```
and the address in `secrets.json`:
```json
"cameras": { "front-door": { "url": "rtsps://192.168.1.1:7441/…" } }
```
`icon` is optional (default `camera`). An address written in `opensky.json` is ignored.

## Weather
```json
"weather": { "provider": "open-meteo" }
```
- `"open-meteo"` (default) is free and needs no account or key.
- `"openweathermap"` needs a free API key from <https://openweathermap.org/>, put in `secrets.json → weather.openweathermap.apiKey`.
- `"showLow": true` shows each day's low next to its high on the Home week ("45° 32°"). Default: the high only.
  On the phone: Extras → Forecast on Home.

## Header (top bar)
```json
"header": {
  "holidays": "US",
  "occasions": [ { "name": "Anniversary", "month": 6, "day": 14 } ],
  "birthdaysFromCalendar": true,
  "sports": { "league": "nfl", "team": "NE" }
}
```
- The top-right pill counts down to the next holiday, occasion or birthday.
  - Holidays follow `calendar.holidays` (your country); `header.holidays: "none"` leaves them out of the pill.
  - `occasions`: your own yearly dates. `month` runs 1–12.
  - `birthdaysFromCalendar`: calendar events with "Birthday" or "Bday" in the title count as birthdays.
- `sports`: a pill shows your team's next game (opponent, day and time, channel). On game day it shows today's time and
  channel, then the live score and the result, with the next game beside them. It looks about two months ahead (three weeks for
  college basketball), so in the off-season there's no pill.
  - Leagues: `nfl`, `college-football`, `nba`, `wnba`, `mens-college-basketball`, `mlb`, `nhl`, `mls`, `nwsl`, `epl`.
  - `team` is the short code shown on scoreboards (`NE`, `BOS`, `LAL`…). Leave it `""` for no sports pill.

## People (who a calendar or list belongs to)
Add the people in your family and say whom each calendar and list is for. Each person shows in the top bar as a circle
with their initial, in their color; tap a circle to show only that person's calendars and lists.

**On the phone:** Settings → Set up from your phone → **Your family** → **People** → *Add a person* (a name and a color). Then, in
**Calendars** and **Lists**, tap a calendar or list (or add one) and choose **Who is it for?**.
- A person can have any number of calendars and lists, and a calendar or list can be for several people
  (a Family calendar, birthdays…): tap all of them.
- **Use the person's color:** a calendar that is for exactly one person can take that person's color. Open the calendar
  on the phone, choose who it's for, and turn on *Use <name>'s color*; the calendar then follows their color if you
  change it later. A calendar for several people keeps its own color. By hand: `"colorFromProfile": true` on the
  calendar source.
- A person can have a **photo**: in the add/edit sheet choose "Choose a photo". It is cropped square and shrunk on the
  phone, and the circle shows it instead of the initial.
- Renaming a person updates everything linked to them; removing a person keeps their calendars and lists, they just
  aren't linked to anyone any more.
- Tapping a circle filters the **calendar page, Home and the lists** to that person. One person at a time: tapping
  another circle switches to them, and tapping the picked person again shows everyone.
- While someone is picked, a calendar or list that is for nobody is hidden (the Holidays calendar always stays).
  The countdown in the top bar follows the filter too.
- The filter is per screen and resets when the screen reloads.

What the phone page writes (you never need to edit this by hand):
```json
"profiles": [ { "name": "Mom", "color": "pink", "photo": "data:image/jpeg;base64,..." }, { "name": "Zoe", "color": "#3b82f6" } ],
"calendar": { "sources": [ { "name": "Family", "type": "local", "profiles": ["Mom", "Zoe"] } ] },
"lists": { "lists": [ { "name": "Chores", "profiles": ["Zoe"] } ] }
```

## Calendars
OpenSky can show any number of calendars, each with its own color. Some can also be **added to and edited from the screen**.

```json
"calendar": {
  "sources": [
    { "name": "Family", "type": "local", "color": "blue" },
    { "name": "School", "url": "https://example.org/school-events.ics", "color": "teal" },
    { "name": "Mom", "color": "pink" },
    { "name": "Shared", "type": "caldav", "color": "green" }
  ],
  "holidays": "US",
  "colors": {
    "calendars": {},
    "rules": [ { "match": "dentist", "color": "indigo" }, { "match": "soccer", "color": "green" } ]
  }
}
```

- `"view": "agenda"` opens the Calendar page on the **agenda** (every event from today on, grouped by day) instead of
  the month. Either way the page has a *Month | Agenda* switch, and it goes back to this view after 5 minutes
  without a touch. On the phone: Calendars → Calendar page opens on.
- `"pastEvents"`: how events that are over look, on the month view, the agenda and Home — `"fade"` (the usual: a
  little faded), `"grey"` (greyed out, and the days already gone are grey on the month view, so today stands out) or
  `"hide"` (left out). On the screen: Settings → Past events (works at once); on the phone: Calendars → Past events.

| Kind | How | Edit from the screen? |
|---|---|---|
| **On the Pi** | `"type": "local"`. Nothing to set up; events are kept on the Pi. | ✅ |
| **A calendar link** (Google, Outlook, iCloud, school or team calendars…) | `"url": "…"` in opensky.json if it's public, or no url and the link in `secrets.json → calendar.sources.<name>` if it's private | read-only |
| **Google, with editing** | `"type": "google", "calendarId": "primary"` — a one-time Google key + sign-in, guided on the phone: [Google Calendar](google-calendar.md) | ✅ |
| **Outlook / Microsoft 365, with editing** | `"type": "outlook", "calendarId": "default"` — register OpenSky once in your Microsoft account + a code sign-in, guided on the phone: [Outlook Calendar](outlook-calendar.md) | ✅ |
| **iCloud, Fastmail, Nextcloud (CalDAV)** | `"type": "caldav"` and the account in `secrets.json` (below) | ✅ |

- `holidays`: your country's public holidays as a calendar (and in the countdown pill): a two-letter country code —
  `"US"` (Google's US list, with Mother's Day, Halloween…), `"GB"`, `"CA"`, `"DE"`, `"AU"`, `"NZ"`… (from Nager.Date, about 200 countries).
  `"holidaysRegion": "GB-SCT"` (or `"CA-ON"`, `"DE-BY"`, `"NZ-AUK"`…) adds that region's own days. `"none"` turns it off.
  Or **a holiday calendar's link** (`"https://…"` or `"webcal://…"`, an .ics), for a list Nager.Date doesn't have.
  On the screen: Settings → Public holidays (every country, by name); on the phone: Calendars → Public holidays (also the link).
- `holidayStyle`: `"event"` (the default: each holiday is an all-day event) or `"day"` (**shaded days**: the day is
  tinted, with the holiday's name, on the month view, Home and the agenda — instead of an event). On the screen:
  Settings → Holidays show as (works at once); on the phone: Calendars → Holidays show as.
- Holidays also move trash and recycling days (see [Trash, recycling and yard waste](#trash-recycling-and-yard-waste)).
- **Colors:** `pink`, `green`, `blue`, `orange`, `yellow`, `emerald`, `purple`, `red`, `teal`, `indigo`, `tan`, `gray` —
  or any color as a code, `"#8cbfc4"` (or `"#8cf"`; upper or lower case): events get a solid bar in that color on a pale
  background of it. Anything else is ignored (the event gets an automatic color). Each event's color is picked in this order:
  1. a matching `rules` keyword in the title
  2. `colors.calendars` (`{ "Mom": "pink" }`)
  3. the calendar's own `color` in `sources`
  4. otherwise a steady automatic color

### Finding a calendar's link
- **Google Calendar** (on a computer): ⚙ Settings → pick the calendar on the left → *Integrate calendar* → copy **Secret address in iCal format**. It's private, so put it in `secrets.json`.
- **Outlook / Microsoft 365**: Settings → Calendar → *Shared calendars* → *Publish a calendar* → choose "Can view all details" → copy the **ICS** link.
- **iCloud** (read-only link): Calendar app → the calendar's ⓘ → **Public Calendar** → copy the link (`webcal://…` works).
- School, team and sports calendars usually offer an "iCal / ICS / Subscribe" link.

A private link goes in `secrets.json` like this. The name must match opensky.json:
```json
"calendar": { "sources": { "Mom": "https://calendar.google.com/calendar/ical/…/private-…/basic.ics" } }
```

### iCloud / Fastmail / Nextcloud with editing (CalDAV)
In `opensky.json`: `{ "name": "Shared", "type": "caldav", "color": "green" }`. Then in `secrets.json`:
```json
"calendar": { "caldav": {
  "Shared": { "url": "https://caldav.icloud.com/", "username": "you@icloud.com", "password": "abcd-efgh-ijkl-mnop", "calendar": "Family" }
} }
```
- **iCloud needs an app-specific password**, not your Apple ID password. Create one at <https://appleid.apple.com> → *Sign-In and Security* → *App-Specific Passwords*.
- `calendar` is the calendar's name as it appears in the Calendar app.
- **Fastmail**: `"url": "https://caldav.fastmail.com/"` with an app password.
- **Nextcloud**: `"url": "https://your-server/remote.php/dav/"`.
- Repeating events are shown, but are changed in your calendar app rather than on the screen.
- The last copy of each calendar is kept on the Pi, so events still show if the internet is down.

## Lists
```json
"lists": {
  "lists": [
    { "name": "To-Dos", "color": "blue" },
    { "name": "Groceries", "color": "orange" },
    { "name": "Shopping", "provider": "todoist", "project": "Shopping", "color": "green" }
  ],
  "refreshMinutes": 2,
  "columns": 4
}
```
- `color`: a palette name (as for calendars) or a color code like `"#8cbfc4"`.
- **On the Pi** (default, no `provider`): items are kept on the Pi.
- **Todoist** (`"provider": "todoist"`): shows a Todoist project, by default the one with the same name as the list. Use `"project": "…"` for a different name, or `"projectId": "…"`.
  - Add your token to `secrets.json → lists.todoist.token`. Find it in Todoist → Settings → *Integrations* → *Developer* → **API token**.
  - Changes on the screen show in the Todoist app, and the other way round. The screen checks every `refreshMinutes`.
- **Home Assistant** (`"provider": "homeassistant", "entity": "todo.shopping_list"`): any Home Assistant to-do list
  (the built-in Shopping List, Local To-do, Google Tasks or others connected to HA). Put your HA address and a
  long-lived access token (HA → your profile → Security) in `secrets.json → homeassistant.url / .token`.
- Home shows the first three lists; the **Lists** page shows them all (`columns` fit across, more scroll sideways). Tap **Add item** to add, tap the circle to check off (with Undo), or tap an item to edit or delete it.

## Chores
A **Chores** page (turn it on in phone setup → Chores, or add `"chores"` to `pages`): a column for each person (see
*People* above) with today's chores to tick off, and a column for chores anyone can do.
- **Tick off** with a tap; tap again to undo. A chore for anyone asks who did it, and they get the stars.
- **Stars:** each chore is worth 1–5 stars. A person's stars for the week are in their column. With a **reward**
  ("20 stars → Movie night") a bar fills up, and the screen celebrates when it's reached.
- **When:** every day, some days of the week, or once a week (it stays on the list every day until it's done that
  week). Morning / afternoon / evening chores are grouped.
- **Other days:** ‹ › go up to a week back or ahead (to tick off yesterday's, or see what's coming).
- **Add and change chores** on the screen (**Edit** → *Add a chore*, or a chore's pencil; tap a person's name for their
  reward) or on the phone (phone setup → Chores). The week starts on `locale.firstDayOfWeek`.
- Kept on the Pi in `config/chores.json` (in backups). Ticks older than 120 days are forgotten. Without people, the
  page is one list of chores.
- After 5 minutes without a touch the page goes back to today.
- **On Home:** today's tile shows how many chores each person has left (a small count in their color), and a check
  when they're all done. Turn it off with `"chores": { "onHome": false }` (phone setup → Chores → *Chores on Home*).

## Meals
```json
"meals": { "slots": ["dinner"], "list": "Groceries", "onHome": true }
```
A **Meals** page (phone setup → Meals, or add `"meals"` to `pages`): the week, one column a day.
- `slots`: which meals to plan — any of `"breakfast"`, `"lunch"`, `"dinner"`, `"snack"` (default: dinner).
- Tap a slot to type a meal, or tap one of your **saved meals**. Tap *Save it as a saved meal* to keep a meal with its
  ingredients for next time. A planned meal can be cleared or moved to another day of the week (swaps).
- **Ingredients to a list:** a planned meal with ingredients has *Add to <list>*: each ingredient that isn't on the list
  already is added. `list` is the list's name (default: your first list); any list works (on the Pi, Todoist, Home Assistant).
- **Saved meals** (top right) can be renamed or deleted; also in phone setup → Meals.
- `onHome`: each day's dinner (or its first meal) on its Home tile (default on).
- Kept on the Pi in `config/meals.json` (in backups); days older than 60 days are forgotten.

## Food
```json
"food": { "radiusKm": 8, "provider": "osm" }
```
A **Food** page (phone setup → Food, or add `"food"` to `pages`): places to eat around the town set under Family.
- **Places from** OpenStreetMap (`"osm"`, the default — free, no account; restaurants, cafés, fast food, bars and ice
  cream, with cuisine, takeout / delivery, phone, website and opening hours where people have added them), or
  **Google** (`"google"`): ratings, price level and hours for more places, with your own Google Places API key in
  `secrets.json → food.google.apiKey` (Google Cloud → enable *Places API (New)* → an API key). OpenSky runs about 9
  searches a month, usually within Google's free monthly credit.
- `radiusKm`: how far (1–40 km; phone setup offers 2–10 miles or 3–20 km). Distances and rough drive times are straight
  lines with a winding-road allowance, not real routes.
- Chips for the kind of place, **Open now**, takeout, delivery and favorites; a cuisine and a sort (closest, A–Z, top
  rated with Google, most chosen). **Surprise me** picks one of the places shown (open ones first).
- Tap a place: its hours for the week, address and phone, a QR code that opens directions on a phone, ♥ favorite,
  **We chose this!** (a tally, with the last time) and the family's note.
- The list is kept on the Pi and fetched again every 30 days (or when the town, distance or source changes); the family's
  favorites, picks and notes are in `config/food.json` (in backups). Opening hours OpenSky can't read for sure show as
  "Hours not listed" rather than a guess.

## Photos
```json
"photos": { "enabled": true, "provider": "folder", "folder": "~/Pictures", "usb": true, "intervalSeconds": 30, "frameMinutes": 10 }
```
- **Photo frame mode** (`frameMinutes`, default 10; `0` = never): after that many minutes without a touch the screen
  shows the photos full screen, with the time, date, weather and what's next on the calendar. A touch goes back to
  where you were (that touch does nothing else). It doesn't start while a timer runs, a popup or the keyboard is open,
  or during the sleep schedule. Also in Settings (on the screen, works at once) and phone setup → Photos.
- `folder`: pictures in this folder and its sub-folders, shuffled. **Add and delete them from your phone:** Set up from your phone →
  **Photos** → *Add photos from this phone* (pick one or many; JPEG, PNG or WebP, up to 40 MB each). Tap a thumbnail to delete that
  photo from the Pi. The list shows the folder as last saved. Or copy files over the network, or with a USB stick and the file manager.
- `usb`: also show photos from a plugged-in USB stick. Put them in a folder named **`OpenSky`** on the stick; the rest of the stick is ignored.
- Two portrait photos are shown side by side. The date a photo was taken is shown when the photo has it.
- **Immich** (your own photo server): `"provider": "immich", "url": "http://192.168.1.20:2283"`. Put an API key in
  `secrets.json → photos.immich.apiKey`; create it in Immich under Account Settings → *API Keys*.
- **Dropbox:** `"provider": "dropbox"` (phone setup → Photos → **Dropbox**). See [Photos from Dropbox](#photos-from-dropbox).
- `"enabled": false`: no photo card.

### Photos from Dropbox
The slideshow can show photos from your Dropbox. It uses the same connection as [Dropbox backups](dropbox-backup.md), so
if Dropbox is already connected there is nothing else to sign in to.

1. Not connected yet? Follow [Dropbox backup](dropbox-backup.md), steps 1 and 2. Connecting also picks Dropbox as the
   nightly backup place. If you only want photos, change **Backup → Back up every night to** (to *Off* or another
   place) before you tap **Save**.
2. Phone setup → **Photos** → **Dropbox** → **Save**.
3. Put photos in **`Apps/<your app name>/Photos`** in your Dropbox. Sub-folders are included. OpenSky makes the
   `Photos` folder the first time it looks, if it isn't there.

- New and removed photos are noticed within about 10 minutes.
- The Pi keeps screen-sized copies in `~/.cache/opensky/dropbox-photos` (up to about 1,000), so photos it already has
  keep showing without internet. A photo you remove from Dropbox is removed from the Pi at the next look, and
  disconnecting Dropbox removes all the copies.
- JPEG, PNG, WebP, GIF, BMP and TIFF up to 20 MB each. Files named like screenshots are skipped.
- **iPhone photos (HEIC)** show only if Dropbox can convert them, which hasn't been checked. If they don't appear, set
  the Dropbox app's camera upload settings to save photos as **JPG**, and upload those photos again.
- The date is shown only for photos named like camera uploads (`2026-07-04 15.30.12.jpg`).

## Trash, recycling and yard waste
```json
"pickup": {
  "trashDay": "monday",
  "recycling": { "day": "monday", "every": 1, "alternate": true, "firstDate": "2027-01-04" },
  "yardWaste": { "day": "after", "every": 1, "months": [4, 11] }
}
```
Small icons appear on pickup days in the week view: a trash can, recycling (a bottle on glass weeks, a box on
cardboard / tins / plastic weeks) and a leaf for yard waste. They move a day later after a holiday. Settings on the
screen and phone setup → Extras set all of this; only `trashDay` is needed.
- **Holidays:** a weekday holiday moves that day's pickup, and the ones after it that week, a day later. Which holidays
  count: in the US, the federal ones; elsewhere (or with a holiday calendar link), the days on your Holidays calendar
  (`calendar.holidays`). Where pickups don't change on holidays, turn off *Holidays move pickups a day later*
  (Settings or phone setup → Extras), or `"holidayRule": "none"` in `pickup`.
- `trashDay`: `"monday"` … `"friday"`. Leave it `""` for no trash icon.
- `recycling` (leave it out = every week with the trash, one icon):
  - `day`: its own weekday, if it isn't picked up with the trash.
  - `every`: `1` every week, `2` every other week, `0` no recycling.
  - `alternate`: `true` when glass and cardboard / tins / plastic take turns (one kind each recycling week).
  - `firstDate`: any date in a week you know — a recycling week (`every: 2`) or a glass week (`alternate`).
- `yardWaste` (leave it out = none): `day` (`"same"` as the trash, `"after"` the trash, or a weekday), `every`
  (`1` or `2`, with `firstDate` for `2`) and `months` (`[4, 11]` = April to November; `[11, 2]` wraps the new year).
- `preset`: a city's full schedule, including yard waste and holidays. Current presets: `"new-bedford-ma"`. Want your city added? Open an issue on GitHub with a link to its schedule, or ask an AI assistant to make one with `lib/pickup-presets/new-bedford-ma.json` as the example.
- **From a calendar:** many cities (and services like ReCollect) publish pickup days as a calendar link.
  `"pickup": { "url": "https://…" }` — or keep it private (it can contain your address): `"url": "secret"` and the
  link in `secrets.json → calendar.sources.Pickup`. Events with "trash/garbage/refuse/rubbish", "recycling",
  "glass" (bottle), "cardboard/paper/tins/plastic" (box) or "yard/leaf/compost" in their names become the icons
  (they don't show as events). Works together with the settings above.
- City-style rules (yard-waste weeks listed one by one…): see the notes at the top of `lib/client/pickup.js`.

## Screen and timers
```json
"sidebar": { "idleReturnMinutes": 5 },
"timer":   { "quickAddMinutes": [5, 10, 15, 30, 45, 60], "chimeVolume": 0.6 }
```
- `idleReturnMinutes`: after this many minutes without a touch, open pop-ups close and the screen returns to the first page. A running timer stays put. `0` turns this off.
- **Sleep** (bottom left) blacks out the screen until the next touch.
- `quickAddMinutes`: the timer's quick buttons. `chimeVolume` runs from 0 to 1.

## On-screen keyboard
```json
"keyboard": { "enabled": true }
```
A keyboard slides up whenever you tap a text box (adding a list item, naming an event, a box in a web page such as
Home Assistant's). Turn it off with `false`
if you use a real keyboard. Dates and times use pickers instead.

## The Settings panel (on the screen)
| Setting | What it does |
|---|---|
| Brightness | Uses the display's backlight (Pi touch displays), the monitor's own brightness over HDMI (most monitors; the installer sets this up), or — if neither works — dims the picture. The panel says which. |
| Dim in the evening | From the time you pick until the morning, brightness goes down to the level you pick. |
| Sleep turns off by | How the screen goes off: **Automatic** (recommended), **Black screen + dim** (works on every screen), **Turn the signal off** (most monitors), **TV standby (HDMI-CEC**, only offered when a TV answers), **Display backlight off** (Pi displays). **Every screen is different — try them with Test** (back after 10 seconds or at a touch). A monitor that turns itself back on when the signal stops is noticed and switched to Black screen + dim; a screen that doesn't come back after waking is retried, then switched too. If none suits your screen, Black screen + dim always works. (There's deliberately no "monitor power-off over HDMI": on some monitors it switches them fully off, and only their power button brings them back.) |
| Sleep at night | The screen goes dark at "Off at" and comes back at "On at". A touch wakes it; it sleeps again after 3 quiet minutes. A running timer keeps it on. |
| Volume / Test | The Pi's speaker volume; Test plays the timer chime. |
| Pages | Turn pages on/off and change their order (also on the phone). |
| Look & extras | Home's right side (the top and bottom card — works at once), accent color, word game (NYT's word or OpenSky's), photo slideshow on/off, past events (faded, greyed out or hidden), public holidays (country) and how they show (events or shaded days), trash, recycling and yard-waste days, and whether holidays move pickups. |
| Backups | Every night to a USB stick, a network folder, the Pi itself or Dropbox ([setup](dropbox-backup.md)) — the list shows what the Pi can reach right now; keep 7–90; passwords included only if you switch it on; **Back up now**. |
| System | Internet, the Pi's address, the OpenSky version (and **Update** when there is one), Reload, Restart OpenSky, Restart Pi, Shut down. The last three ask you to tap twice. |

## Phone setup
```json
"setup": { "port": 8090 }
```
The port the phone page uses while setup is open (only then). Change it if something else on the Pi uses 8090.

## Automatic backups
```json
"backup": { "destination": "/media/pi/MYSTICK", "time": "03:00", "keep": 14, "includeSecrets": false }
```
Easiest from Settings (on the screen) or the phone page → Backup. Backups go to `<destination>/OpenSky-backups/`, one
file per night, the newest `keep` kept. A USB stick that's unplugged is retried every hour. A network folder: mount it
on the Pi (e.g. open it once in the file manager: *Go → Network*) and it appears in the list. Restore a backup from the
phone page → Backup → Restore.

To send backups to Dropbox instead, set `"destination": "dropbox"` (it's listed once Dropbox is connected; see
[Dropbox backup](dropbox-backup.md)). Only one place is used at a time.

## Updates
```json
"update": { "channel": "releases" }
```
`opensky update` (and Settings → Update) installs the newest **release**. `"main"` follows the newest development
version instead — for testers. Either way, a version that doesn't start is rolled back by itself.

