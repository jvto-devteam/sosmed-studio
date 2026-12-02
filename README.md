# Sosmed Studio

Internal panel for the JVTO trip-photo posting queue: what is waiting, what
will go wrong if it is published now, and how the post will look on Instagram
and Facebook.

## Why it exists

The spreadsheet shows the data but not its consequences. Every check in this
panel corresponds to a failure this pipeline has already hit in production:

- a carousel with fewer than 2 photos is refused by Instagram at publish time,
  and the queue silently skips the row
- a package code missing from the shop catalog publishes without a product tag
- a product still `pending` review has its tag rejected outright
- `Is Uploaded IG` set TRUE with no timestamp is a hand edit that strands the
  trip forever

## Architecture

    crew portal ──writes──> Google Sheet <──reads── this panel
                                  ^
                                  └──publishes── GitHub Actions
                                                 (jvto_instagram_automation)

The panel edits the sheet and asks GitHub Actions to publish. It never talks to
Instagram itself: Actions stays the only publishing path, so the tested Python
publisher remains the single implementation.

Writes are one cell at a time - caption, or photo order - never a whole row.
crew-portal rewrites every column on submit because it owns the record; a
narrow write here cannot clobber a column the panel never showed. Before each
write the row is re-read and refused if the trip has been published or the
booking id has moved.

That is a check, not a lock. crew-portal serialises its writes with a cache
lock this app cannot join, so a crew submit landing in the same second still
wins. The window is small and the failure is visible - the edit simply does not
appear - which is the trade taken for not routing every write through
crew-portal.

Google and Meta credentials live in Composio, not here. This app holds only its
own Composio API key.

## The column contract

`src/lib/sheet.ts` mirrors a layout shared with two other codebases:

- `crew-portal` — `app/Services/TripPhotoSheet.php`
- `jvto_instagram_automation` — `src/jvto_instagram_automation/sheet_queue.py`

Columns are appended, never inserted. A new column goes on the end, in all
three places, or the publisher reads the wrong cells.

## Two Instagram ids

`INSTAGRAM_BUSINESS_ACCOUNT_ID` is not the id the publisher posts with. The
shopping edges (`available_catalogs`, `catalog_product_search`) exist only on
the Business Account id; asking the Instagram-Login id for them answers
"nonexisting field".

## Product ids

The ids that work in `product_tags` come from `catalog_product_search`, not the
catalog's own `/products` edge. Ids from the wrong catalog are refused with
"Cannot tag product".

## Running

    cp .env.example .env.local   # fill it in
    npm run dev

## The forecast

`src/lib/schedule.ts` predicts when each queued trip will publish, from the
publisher's own selection rules rather than a guess: a trip stranded on one
platform is repaired first and ignores the interval, the oldest queued trip
goes once four days have elapsed, and a row failing its checks is skipped and
consumes no slot.

GitHub Actions runs the cron daily and is routinely a few minutes late, so
every time shown means "at the earliest".

The interval is read live from the `TRIP_POST_INTERVAL_DAYS` repo variable on
the automation repo - the same value the workflow passes to the publisher - so
changing it in the header changes both the schedule and the forecast at once.
The cron hour is still mirrored here as a constant and does drift if it is
changed in the workflow alone.

## Uploading a photo

Files go to crew-portal, not to storage owned by this app. A photo added here
sits in the same carousel as photos the crew uploaded, so it has to be on the
host Instagram already fetches, in the same directory, with the same URL shape.
crew-portal owns that disk and already refuses to write a URL Instagram cannot
reach, so `POST /api/trip-photos` there does the storing, guarded by
`CREW_PORTAL_UPLOAD_TOKEN` rather than a crew login.

`src/lib/prepare.ts` fits the image to 1080x1350 before upload and mirrors
crew-portal's `resources/js/utils/prepareTripPhoto.js`. The two must stay in
step: Instagram takes the aspect ratio of the first carousel item and
centre-crops the rest, so a photo of a different shape either loses its own
sides or forces the crop onto every other photo in the trip.

## Queue order

Dragging a trip in the sidebar writes a position into the sheet's `Urutan`
column, and the publisher sorts by it. A row with no position sorts after every
numbered one, so a trip the crew has just submitted joins the back rather than
jumping an order someone arranged by hand.

The whole order is written in one batch. A cell at a time would leave the queue
half-reordered if the second write failed, and two trips sharing a position is
worse than the old order - which of them goes first would then be decided by
row number rather than by anyone's choice.

## Not built yet

Per-trip scheduling: a specific date and time for one trip, rather than a
position in the queue.
