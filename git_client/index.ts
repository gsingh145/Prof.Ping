import { graphql } from "@octokit/graphql";
import dayjs from "dayjs";
import dotenv from "dotenv";
import Fuse from "fuse.js";


// ---------- CONFIG ----------
dotenv.config();
const GITHUB_TOKEN = process.env.GITHUB_TOKEN!;

if (!GITHUB_TOKEN) {
  throw new Error("Set GITHUB_TOKEN env variable");
}


// ---------- GITHUB CLIENT ----------
const gh = graphql.defaults({
  headers: {
    authorization: `token ${GITHUB_TOKEN}`,
  },
});

// ---------- SCORING WEIGHTS ----------
const EVENT_WEIGHT: Record<string, number> = {
  AUTHORED_PR: 2.0,
  APPROVED: 1.5,
  CHANGES_REQUESTED: 3.0,
  COMMENTED: 1.0,
};

// Exponential recency (90‑day scale)
function recencyMultiplier(daysAgo: number) {
  return Math.exp(-daysAgo / 90);
}

// ---------- FETCH Merged PRS + FILES + REVIEWS ----------
async function fetchRecentMergedPRs(owner: string, name: string, first = 100) {

  const { repository } = await gh<{ repository: any }>(
    `
query($owner: String!, $name: String!, $first: Int!) {

  repository(owner: $owner, name: $name) {

    pullRequests(
      first: $first,
      states: MERGED,
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {

      nodes {
        number
        title
        mergedAt

        files(first:100) {
          nodes {
            path
          }
        }

        reviews(first: 100) {
          nodes {
            author {
              login
            }
            state
            submittedAt
          }
        }

        author {
          login
        }
      }

    }
  }
}
`,
    {
      owner,
      name,
      first,
    }
  );

  return repository.pullRequests.nodes;
}

// ---------- FILTER PRS BY QUERY ----------
function filterPRsByQuery(prs: any[], query: string) {
  if (!query || query.trim() === "") return prs;

  const keywords = query.toLowerCase().split(" ").filter(k => k.trim() !== "");

  return prs
    .map(pr => {
      const searchable = [
        pr.title ?? "",
        ...pr.files.nodes.map((f: any) => f.path)
      ].join(" ").toLowerCase();

      // count how many keywords match
      const matchCount = keywords.filter(k => searchable.includes(k)).length;

      return { pr, matchCount };
    })
    .filter(x => x.matchCount > 0) // keep PRs with at least one match
    .sort((a, b) => b.matchCount - a.matchCount) // sort by # of keywords matched
    .map(x => x.pr);
}

// ---------- BUILD EVENTS ----------
interface Event {
  user: string;
  event: string;
  daysAgo: number;
}

function buildEvents(pr: any): Event[] {
  const events: Event[] = [];

  const mergedAt = dayjs(pr.mergedAt);
  const daysAgo = dayjs().diff(mergedAt, "day");

  // authored
  if (pr.author?.login) {
    events.push({
      user: pr.author.login,
      event: "AUTHORED_PR",
      daysAgo,
    });
  }

  // reviews
  pr.reviews.nodes.forEach((r: any) => {
    const reviewer = r.author?.login;
    const state = r.state;

    if (!reviewer) return; // skip bots

    events.push({
      user: reviewer,
      event: state,
      daysAgo: dayjs().diff(dayjs(r.submittedAt), "day"),
    });
  });

  return events;
}

// ---------- SCORE AGGREGATION ----------
function aggregateScores(events: Event[]) {
  const scores: Record<string, number> = {};

  events.forEach(({ user, event, daysAgo }) => {
    const weight = EVENT_WEIGHT[event] ?? 0;
    const recency = recencyMultiplier(daysAgo);

    const points = weight * recency;

    scores[user] = (scores[user] ?? 0) + points;
  });

  return scores;
}

export async function findExperts(owner: string, name: string, query: string) {
  const prs = await fetchRecentMergedPRs(owner, name);
  const matched = filterPRsByQuery(prs, query);
  
  const allEvents: Event[] = [];
  matched.forEach(pr => allEvents.push(...buildEvents(pr)));
  
  // track count + last active per user
  const scores: Record<string, number> = {};
  const eventCount: Record<string, number> = {};
  const lastActive: Record<string, number> = {};

  allEvents.forEach(({ user, event, daysAgo }) => {
    const weight = EVENT_WEIGHT[event] ?? 0;
    scores[user] = (scores[user] ?? 0) + weight * recencyMultiplier(daysAgo);
    eventCount[user] = (eventCount[user] ?? 0) + 1;
    lastActive[user] = Math.min(lastActive[user] ?? 9999, daysAgo);
  });

  return Object.entries(scores)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([user, score]) => ({
      user,
      score,
      eventCount: eventCount[user],
      lastActiveDaysAgo: lastActive[user],
    }));
}

// run().catch(console.error);