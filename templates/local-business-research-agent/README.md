# Research local businesses in chat with Google Maps data

An n8n chat agent that answers questions about local businesses with live Google Maps data from lobstr.io: "Which ramen places in Austin have the best recent reviews, and what do people complain about?"

![The workflow](workflow.png)

## How it works

1. **When a question is asked in chat** starts the workflow with your message.
2. **Local business research agent** (n8n's AI Agent, with Claude Sonnet 5 and a conversation memory) decides which lobstr.io tools to call.
3. Three lobstr.io tools, each one operation of the [catalog](https://api.lobstr.io/v2/catalog.md):
   - **Search places on Google Maps**: `google_maps/places/search`, 20 places with their rating, review count, address and website.
   - **Get a place's details**: `google_maps/places/get`, hours, phone, rating distribution and review topics.
   - **Read a place's reviews**: `google_maps/reviews/list`, 20 reviews in the order the agent picks (newest, lowest, highest or relevant).
4. The agent answers with the places' names, ratings and short quotes from their reviews.

Each tool call reads one page and costs 1 lobstr.io credit. The system message caps an answer at 8 calls; the example question above took 7 (one search, then the newest and the lowest rated reviews of three places).

## What this template shows

Four patterns that carry over to any agent that uses a community node as a tool:

1. **Tool description.** The model reads it to pick a tool, so each one says what goes in and what comes back.
2. **Defined by agent.** The model writes only these fields: the query, the place and the order of the reviews. The operation, the page size and the returned fields stay fixed.
3. **Record Fields.** Each tool keeps only the fields the answer needs, 5 to 10 per record. A page of 20 places drops from 65.5 KB to 5.2 KB of JSON, and a page of 20 reviews from 30.7 KB to 3.4 KB: about ten times fewer tokens per call.
4. **Budget.** Each call reads one page for 1 lobstr.io credit. The system message allows 8 calls per answer, and the reviews of 3 places at most unless the user asks for more.

## Setup

1. On a self-hosted n8n, install the community node `@lobstrio/n8n-nodes-lobstr` from **Settings > Community nodes** ([installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/)).
2. Import [workflow.json](workflow.json).
3. Create a **lobstr.io API** credential with the key from the [API page](https://app.lobstr.io/dashboard/api) of your lobstr.io account, and select it in the three lobstr.io tools.
4. Add an Anthropic credential to the chat model, or replace it with another chat model.
5. Open the chat and ask your question.

## Customization

- Edit the agent's system message to change its rules, its call budget or the format of its answers.
- Add other lobstr.io operations as tools, such as Yelp or TripAdvisor reviews: pick them in the **Operation ID** list of a lobstr.io tool.

Tested with `@lobstrio/n8n-nodes-lobstr` 1.0.0 on n8n 2.50.6.
