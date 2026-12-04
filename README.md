# @lobstrio/n8n-nodes-lobstr

The [lobstr.io](https://www.lobstr.io) node for [n8n](https://n8n.io): structured data from websites in your workflows and your AI agents. Places and their reviews on Google Maps, homes on Airbnb, hotels on Booking.com, reviews on TripAdvisor and Yelp, listings, news, posts and profiles on X, the contacts on a company's website, and more each week. One call returns one page of records as JSON, with the same fields every time.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [How a run works](#how-a-run-works)
- [Use it as an AI agent tool](#use-it-as-an-ai-agent-tool)
- [Example](#example)
- [Compatibility](#compatibility)
- [Updating from 0.1.x](#updating-from-01x)
- [Resources](#resources)

## Installation

In n8n, open **Settings > Community Nodes**, select **Install**, and enter `@lobstrio/n8n-nodes-lobstr`. See n8n's [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

If `@lobstrio/n8n-nodes-lobstr-io` is installed, uninstall it first: it is the same node under its former name, and both define the **lobstr.io API** credential.

## Credentials

1. Create a lobstr.io account and copy your API key from the [API page](https://app.lobstr.io/dashboard/api) of the app.
2. In n8n, create a **lobstr.io API** credential and paste the key in **API Key**.

n8n sends it as `Authorization: Bearer <key>` and checks it against `GET /v2/balance`, which costs nothing. See [Authentication](https://docs.lobstr.io/authentication).

## Operations

| Resource | Operation | What it does |
|---|---|---|
| Operation | **Run** | Runs one operation of the [catalog](https://api.lobstr.io/v2/catalog.md) (`POST /v2/run`) and returns its records: one page, or every page. |
| Operation | **Get** | An operation's options, the fields of its records, its price and its pagination. |
| Operation | **Get Many** | Searches the catalog for the operations that return the data you need ("reviews of a restaurant on google maps"). |
| Account | **Get Balance** | The credits your account can spend, and its plan. |
| Feedback | **Send** | Tells lobstr.io's team what went wrong or what you need: a failed call, a missing field or operation. Free. |

An operation is named `source/resource/verb`: `google_maps/places/search`, `google_maps/reviews/list`, `airbnb/homes/search`, `x/tweets/search`. **Run** lists them all with their price, and its options appear as fields once you pick one. New operations show up in the list as soon as lobstr.io ships them: the node reads the public catalog.

## How a run works

- **One call, one page.** A call returns one page of records (20 Google Maps places, 20 reviews, 18 Airbnb homes...) and costs the credits its operation shows, a page at a time. An empty page and a failed call are free.
- **Return All / Limit.** With **Limit**, the node reads pages until it has that many records: 20 Google Maps reviews are one call, 50 are three. With **Return All**, it follows `next` to the last page, up to **Max Pages** (100 by default).
- **Options.** Fill the operation's options as fields, or switch **Define Options** to **Using JSON** and paste them as one object: `{"place": "ChIJM8w7rqS1RIYRhEz2-KuoqzE", "sort": "newest"}`.
- **Record Fields.** Keep only the fields you need (`name`, `rating.value`, `address.full`): items stay small. `object`, `id` and `position` always come.
- **Output.** One item per record (default), or one item per page with `results`, `count`, `cost`, `has_more` and `next`.
- **Concurrency.** Each plan runs a number of calls at once. When they are all busy, lobstr.io answers `429 concurrency_limit` with `retry_after`; the node waits that long and calls again (60 seconds at most; turn **Wait at Concurrency Limit** off to fail at once instead). Every call carries an `Idempotency-Key`, so a call sent again never runs or bills twice.
- **Errors.** lobstr.io's own message is shown as it is, with the option at fault and a link to the docs.

## Use it as an AI agent tool

The node can be connected to n8n's **AI Agent** as a tool. Give the agent **Get Many** to find the operation, **Get** to read its options and fields, and **Run** with **Define Options: Using JSON** so it can fill the options itself, for instance with `{{ $fromAI('options', 'The operation options as a JSON object', 'json') }}`.

lobstr.io also runs a hosted MCP server at `https://api.lobstr.io/v2/mcp`, which n8n's **MCP Client Tool** can use with the same API key (header `Authorization: Bearer <key>`).

## Example

The newest Google Maps reviews of a place, from its name:

1. **lobstr.io: Run**, operation `google_maps/places/get`, options `{"place": "Franklin Barbecue, Austin"}`: one record with the place's `id`, name, phone, website, rating and address (1 credit).
2. **lobstr.io: Run**, operation `google_maps/reviews/list`, option `place` set to `{{ $json.id }}` and `sort` to `newest`, Limit 50: 50 reviews with their rating, text, date, author and owner reply (3 calls, 3 credits).

## Compatibility

Tested with n8n 2.50.6 on Node.js 24. No runtime dependencies.

## Updating from 0.1.x

1.0.0 is a new node for lobstr.io's API v2. It replaces the nodes of 0.1.x (**Lobstr** and **Lobstr Trigger**) and their credential: after the update, workflows that use them show them as unknown nodes. Rebuild them with the **lobstr.io** node, or stay on 0.1.3 to keep them as they are.

## Resources

- [lobstr.io API docs](https://docs.lobstr.io)
- [The catalog of operations](https://api.lobstr.io/v2/catalog.md), each with its options, records and price
- [Pricing](https://www.lobstr.io/pricing)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE.md)
