## In one minute

An **alert** is the portal telling people that a reading has passed a limit, so they can act, for example block the line when water is over the rail.

Every alert comes from an **alert rule**. A rule says: *when this reading passes this limit, at these stations, send this message to these people.* Administrators set the rules under **Admin → Alert rules**.

!flow.svg

The rest of this document explains each setting, follows one alert from start to finish, and lists every rule in use.

## The settings on a rule

| Setting | What it means | Example |
| --- | --- | --- |
| Limit (Value) | The number that must be reached | 25 mm of rain |
| Window | What is compared with the limit: the reading *now*, or the *total* over the last 1 hour, 3 hours or 3 days. “Rolling” means always counting back from this moment | “3 days (rolling)”: all the rain in the last 72 hours |
| Dwell | How long the reading must **stay** past the limit before the alert is raised. It stops one short spike from raising an alert. Some rules also have a dwell for clearing: the reading must stay back under the limit this long before the alert ends | Heat: 38 °C for more than 5 minutes raises it; under 38 °C for more than 10 minutes clears it |
| Vigilance | A **watch period** after the reading falls back under the limit. The alert and its instructions stay in force until it ends, because the danger can come later | After 3 days of heavy rain, keep watching for 48 hours: the ground is soaked and flooding can still come |
| Reset the countdown | If the limit is reached again during the watch period, the full watch period starts again | 120 mm reached again 20 hours into the 48: the 48 hours start over when it next falls back |
| Severity | How serious: **Alert** (red), **Warning** (amber) or **Information** | Water over the rail foot is an Alert |
| Applies to | The stations the rule checks. Only stations with that sensor can be chosen | Rain rules: Marrickville and Belmore triangle |

**In short:** the *window* decides what is measured, the *dwell* decides how long it must last before an alert, and the *vigilance* decides how long to keep watching afterwards.

## One alert from start to finish

The **3-day rain rule** at Marrickville: limit 120 mm, window 3 days (rolling), vigilance 48 hours, reset the countdown on.

!timeline.svg

1. **Alert raised.** The rain in the last 72 hours reaches 120 mm. The alert goes out: *“Three-day rainfall total exceeded. Network flooding vigilance in force for 48 hours.”*
2. **Watch starts.** As old rain drops out of the 72 hours, the total falls below 120 mm. The 48-hour watch starts. The alert stays in force.
3. **Limit reached again.** More heavy rain lifts the total past 120 mm during the watch. The alert is active again.
4. **Watch starts again.** When the total falls back, the full 48 hours start again, not what was left of the first.
5. **All clear.** 48 hours pass with the total under 120 mm. The alert ends and an all-clear is recorded.

The 1-hour (25 mm) and 3-hour (45 mm) rain rules work the same way, with watch periods of 6 and 12 hours. Admin → **Rain rule test** plays this out with test rainfall, step by step.

## Every alert rule today

| Rule | Raised when | Window | Dwell | Vigilance | Severity | Stations |
| --- | --- | --- | --- | --- | --- | --- |
| Rain — intensity | Rain ≥ 25 mm | 1 hour | – | 6 hours, reset on | Alert | Marrickville, Belmore |
| Rain — short accumulation | Rain ≥ 45 mm | 3 hours | – | 12 hours, reset on | Alert | Marrickville, Belmore |
| Rain — multi-day | Rain ≥ 120 mm | 3 days | – | 48 hours, reset on | Alert | Marrickville, Belmore |
| Flood — standing water | Water ≥ 80 mm | Now | – | – | Alert | All 6 flood stations |
| Flood — above rail foot | Water ≥ 200 mm. Block the line | Now | – | – | Alert | All 6 flood stations |
| Flood — rate of rise | Rising ≥ 60 mm an hour | Over 10 minutes | – | – | Warning | All 6 flood stations |
| Flood — trending down | Falling for 10 minutes after the line was blocked. Start staged reinstatement | Now | 10 minutes falling | – | Warning | All 6 flood stations |
| Temperature — heat 1 | ≥ 38 °C | Now | Over 5 minutes to raise, under 38 °C for 10 minutes to clear | – | Warning | Dulwich Hill, Belmore, Windsor Road |
| Temperature — heat 2 | ≥ 45 °C | Now | Over 5 minutes to raise, under 45 °C for 10 minutes to clear | – | Alert | Dulwich Hill, Belmore, Windsor Road |
| Wind — gust | Gust ≥ 75 km/h | Now | – | – | Warning | Dulwich Hill, Belmore, Windsor Road |
| Wind — gust (alert) | Gust ≥ 85 km/h | Now | – | – | Alert | Dulwich Hill, Belmore, Windsor Road |
| Wind — extreme | Gust ≥ 120 km/h. Block the line | Now | – | – | Alert, **switched off** | Dulwich Hill, Belmore, Windsor Road |

These are the proposal's example values, waiting for MTS to confirm them. The wind rules' dwell is still to be set.

## Who is told, how fast, and who takes it

- **Who:** each rule names one or more **recipient groups**, such as *Ops controllers* or *CJC-T*. The groups and their members are set under **Admin → Recipients**.
- **How:** on screen, a browser message (web push) and email. SMS is not part of this project. Each person chooses, under **Settings**, which of these they get and for which levels; a failed email is tried twice more.
- **Checking it works:** **Send test** on a group under **Admin → Recipients** sends a test by email and web push, and lists who it reached.
- **How fast:** a weather alert must reach its people within **5 minutes** of the limit being passed; a system fault within **30 minutes**.
- **Acknowledging:** anyone told can open the alert and click **Acknowledge this alert**. Their name and the time are saved, so everyone can see it is being handled. An alert that clears by itself needs no acknowledgement.
- **Kept:** every alert stays in the **Alerts** page and the audit trail.

### Alerts the system raises about itself

- **No data:** a station that sends nothing for **15 minutes** shows *No data*, and a system fault is raised, so silence is never mistaken for “all OK”.
- **Low battery:** a station battery at or below **40%** raises a system fault.
- **A new sensor** shows on the map straight away, marked *new*, but raises **no alerts** until it is put in service under Admin → Stations → Edit.

## What works today, and what is still to come

|  | Today | Still to come |
| --- | --- | --- |
| Rules | Edited and saved for good; every change is versioned and in the audit trail | Done |
| Alerts | Shown from demo data, with the rule logic above | Raised from real logger data |
| The alert engine | Built and tested: window, dwell, vigilance and reset, on readings sent to the server. Gives the same results as **Admin → Rain rule test** | Real readings from the loggers |
| Emails and browser messages | Sent to the recipient groups; each person chooses theirs under Settings | Done |
| Limits | Example values from the proposal | Final values confirmed by MTS |
