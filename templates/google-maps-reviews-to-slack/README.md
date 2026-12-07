# Get new Google Maps reviews in Slack, with an AI-drafted reply to the bad ones

An n8n workflow that reads the newest Google Maps reviews of your places every morning, with live data from lobstr.io, and posts each new one in a Slack channel. A low rating with no reply from the owner is posted as an alert, with a reply that Claude drafted in the language of the review, ready to copy into Google.

![The workflow](workflow.png)

## How it works

1. **Every morning at 8** starts the workflow.
2. **Settings** holds the places, the Slack channel and the thresholds. **One item per place** reads the places one by one.
3. **Read the newest reviews** runs the lobstr.io operation [`google_maps/reviews/list`](https://www.lobstr.io/store/google_maps/reviews/list) once per place: the 20 newest reviews for 1 credit.
4. **Keep recent reviews** drops the reviews older than `max_age_days`. **Skip reviews already posted** drops the ones an earlier run posted, by the review's id.
5. **Write the message** puts together the stars, the quoted text, Google's translation when the review is in another language, the author, the date and a link to the review.
6. **Low rating with no reply?** sends a rating at or below `low_rating` with no owner reply to **Draft a reply**, and every other review to **Post the new review**.
7. **Draft a reply** asks **Claude Sonnet 5** for the owner's answer: in the language of the review, under 80 words, naming the problem the reviewer describes, with no promise of a refund. **Alert: answer this review** posts the review and the draft.
8. If a place cannot be read, **Report a place that failed** posts lobstr.io's error, which says what to fix.

Two places read every morning cost 2 lobstr.io credits a day, plus a few hundred tokens of the chat model for each bad review.

## Setup

1. On a self-hosted n8n, install the community node `@lobstrio/n8n-nodes-lobstr` from **Settings > Community nodes** ([installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/)).
2. Import [workflow.json](workflow.json).
3. Create a **lobstr.io API** credential with the key from your lobstr.io [API page](https://app.lobstr.io/dashboard/api), and select it in **Read the newest reviews**.
4. Add an Anthropic credential to **Claude Sonnet 5**, or replace it with another chat model.
5. Create a Slack app whose bot token has the `chat:write` scope, add it as a **Slack API** credential in the three Slack nodes, and invite the bot to your channel.
6. In **Settings**, set:
   - `places`: a list of `{ "name": ..., "place": ... }`, where `place` is a Google place id (`ChIJ...`), a cid, or the link of the place's page on Google Maps (a `maps.app.goo.gl` short link is not taken);
   - `slack_channel`, such as `#google-reviews`;
   - `max_age_days` (3): the first run posts only the reviews of the last 3 days;
   - `low_rating` (3): ratings at or below it, with no owner reply, are posted as alerts;
   - `language` (en): the language Google translates the reviews into.
7. Run the workflow once, then activate it.

## Customization

- Change the schedule in **Every morning at 8**.
- Edit the text of the Slack nodes, or post the alerts to another channel.
- Edit the prompt of **Draft a reply** for your tone, length and signature.
- For a place with more than 20 reviews a day, raise the **Limit** of **Read the newest reviews**: each page of 20 costs 1 credit.
- Read Yelp or TripAdvisor reviews with `yelp/reviews/list` or `tripadvisor/reviews/list` in the **Operation ID** list.

Tested with `@lobstrio/n8n-nodes-lobstr` 1.0.0 on n8n 2.50.6.
