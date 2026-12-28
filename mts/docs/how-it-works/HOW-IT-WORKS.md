## In one minute

The MTS Weather Portal is a website that watches the weather and water level at **seven places on the Sydney Metro M1 line**. It does three jobs:

- **Shows** the latest readings from every station.
- **Warns** people when a reading passes a limit, for example when water is rising over the track.
- **Remembers** every reading, so anyone can look back later.

!diagram.svg

**Today it is a prototype.** Every screen works, but the readings are demo data, not real measurements. The last section lists what is still to come.

## The seven stations

Each station has only the sensors its location needs.

| Station | Flood | Rain | Wind | Weather | Pumps |
| --- | --- | --- | --- | --- | --- |
| 1. Marrickville | Yes | Yes | – | – | Yes |
| 2. Marrickville–Dulwich Hill | Yes | – | Yes | Yes | – |
| 3. Canterbury | Yes | – | – | – | – |
| 4. Campsie | Yes | – | – | – | – |
| 5. Belmore triangle | Yes | Yes | Yes | Yes | – |
| 6. Lady Game Drive (tunnel) | Yes, up and down tunnel | – | – | – | – |
| 7. Windsor Road SSC | – | – | Yes | Yes | – |

What each group measures:

- **Flood:** a radar measures the water level in millimetres. A float switch beside it is the backup and says only WET or DRY.
- **Rain:** a rain gauge counts how much rain falls.
- **Wind:** speed, gusts and direction.
- **Weather:** air temperature, humidity and pressure.
- **Pumps:** whether each pump is ON or OFF, and a log of every run. The portal only shows this; the pump panel on site starts and stops them.

## What each page is for

The menu runs across the top, in this order:

| Page | Open it to | Good to know |
| --- | --- | --- |
| Map | See all stations at once | Click a station for a quick view. Switch between Plain, Map and Satellite. Close a card with × and click its pin to bring it back. Untick *Lock position* on a card to drag it anywhere; *Reset positions* puts them all back |
| Station | See one station in detail | The line at the top says if anything is wrong. Below it: flood, rain, wind and weather, each with a chart |
| Trends | See how readings changed over time | *By station* shows everything at one station. *By parameter* compares all stations on one chart. Both can be exported |
| Flood | Follow a flood at Marrickville | Water level, the pumps and a log of events, on one screen |
| History | Look up past readings | Choose locations, readings and dates, then export the result to a CSV file |
| Alerts | See every alert and deal with it | Filter by type, location or date |
| Admin | Set the system up | For administrators. See *Admin* below |

## What the colours mean

- **Green:** all readings are within their limits.
- **Amber:** a reading is getting close to a limit, or a sensor has stopped answering.
- **Red:** a reading has passed its alert limit. A ▲ appears beside it.
- **Grey:** the station is offline.

These are the limits:

| Reading | Amber (warning) | Red (alert) |
| --- | --- | --- |
| Rain in 1 hour | 20 mm | 25 mm |
| Rain in 3 hours | – | 45 mm |
| Rain in 3 days | – | 120 mm |
| Water level | 60 mm | 80 mm: water is standing. 200 mm: water is over the rail foot, block the line |
| Temperature | 38 °C | 45 °C |
| Wind gust | 75 km/h | 85 km/h. 120 km/h: block the line |

These are example values from the proposal. MTS confirms the final ones, and an administrator can change them at any time.

## What happens when a limit is passed

Example: 25 mm of rain falls at Marrickville in one hour.

1. **The alert is raised.** A banner appears at the top of every page, and Marrickville turns red on the map.
2. **People are told.** Each alert rule names the groups to inform, such as *Ops controllers*. They get an email and a browser message.
3. **Someone takes it.** They open the alert and click **Acknowledge**. Their name and the time are saved, so everyone knows it is being handled.
4. **The system keeps watching.** After heavy rain, the rule stays on watch for 6, 12 or 48 hours, because flooding can come later. More heavy rain starts the count again.
5. **It is kept.** The alert stays in the Alerts page for later review.

If a station sends nothing for 15 minutes, the portal shows **No data** for it, so silence is never mistaken for “all OK”.

## Admin: setting the system up

Admin has six tabs:

| Tab | What you do there |
| --- | --- |
| Users | Add people, choose their role and which stations they can see, suspend or remove them |
| Alert rules | Set the limits, the alert wording, which stations a rule covers and who is told |
| Stations | Add a station, change its details, and add or change its sensors |
| Sensor types | Keep the list of sensor types, such as *Rain gauge*. Stations pick from this list |
| Rain rule test | Play a pretend rainfall to see when the 3-day rain alert starts and stops |
| Recipients | Make the groups of people that alerts are sent to |

### Who can do what

| Role | In simple words |
| --- | --- |
| Administrator | Everything |
| Operator | Sees everything and acknowledges alerts |
| Pump Controller | The same as an Operator for now, because the portal does not control the pumps |
| Maintainer | Looks after the equipment and acknowledges alerts |
| Analyst | Looks at history and exports data |
| Viewer | Looks only |

### Add a sensor to a station

1. Open **Admin → Stations** and click **Edit** on the station.
2. Click **Add sensor**.
3. Choose the type and enter the serial number. Change the suggested name if you like.
4. Click **Add sensor**. It is listed as *Commissioning*, which means it is fitted but not trusted yet.
5. When it has been checked, click **Put in service**. Its readings now show on the map and the station page.

A station can have two of the same sensor, for example *Rain gauge* and *Rain gauge 2*. If the type you need is not in the list, add it first under **Sensor types**.

### Add a new station

1. Open **Admin → Stations** and click **Add station**.
2. Enter its name and logger ID.
3. Choose its sensors, then the alert rules that should watch it.
4. Check the summary and click **Add station**.

### Change an alert limit

1. Open **Admin → Alert rules** and click **Edit** on the rule.
2. Change **Value**, then save.

### Add a person

1. Open **Admin → Users** and click **Add user**.
2. Enter their name and email, and choose a role.
3. Click **Send invitation**. They set their own password.

## What works today, and what is still to come

The screens are ready to look at and try. The parts behind them are not built yet.

|  | Today (prototype) | Still to come |
| --- | --- | --- |
| Readings | Demo data | Real data sent by the loggers |
| Changes you make | Lost when the page is refreshed | Saved for good |
| Emails and browser messages | Not sent | Sent to the right people |
| Sign-in | Shared logins, all with full access | A login and a role for each person |
| A second sensor of the same type | Its readings show, but it does not raise alerts | To be decided with MTS |
| Limits | Example values | Final values confirmed by MTS |
