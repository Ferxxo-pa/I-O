import { initials } from "@shared/hud";
import { squareFetch } from "../square/client";

export type NamedMember = {
  id?: string;
  given_name?: string;
  family_name?: string;
  status?: string;
};

const cache = new Map<string, NamedMember>();

export function clearTeamNames() {
  cache.clear();
}

export function rememberTeamMembers(members: readonly NamedMember[]) {
  for (const member of members) {
    if (member.id) cache.set(member.id, member);
  }
}

export function cachedMembers(): NamedMember[] {
  return Array.from(cache.values());
}

export function memberName(member: { given_name?: string; family_name?: string } | undefined): string {
  return [member?.given_name, member?.family_name].filter(Boolean).join(" ").trim();
}

export function isPlaceholderName(name: string): boolean {
  const value = name.trim().toLowerCase();
  return value === "" || value === "square" || value === "team" || value === "hourly";
}

/** Prefer a Square team member over a wage title or the word Square. */
export function preferPersonName(current: string | undefined, incoming: string, wageTitle?: string): string {
  const next = incoming.trim();
  const prev = (current ?? "").trim();
  const title = wageTitle?.trim().toLowerCase() ?? "";
  const nextIsPerson = Boolean(next) && !isPlaceholderName(next) && next.toLowerCase() !== title;
  if (!prev) return next || "Square";
  if (!nextIsPerson) return prev;
  if (isPlaceholderName(prev) || (title && prev.toLowerCase() === title)) return next;
  if (!prev.includes(" ") && next.includes(" ")) return next;
  return prev;
}

export function resolveTimecardNames<T extends { personId: string; name: string }>(
  cards: readonly T[],
  members: readonly NamedMember[],
): T[] {
  const byId = new Map<string, string>();
  for (const member of members) {
    if (!member.id) continue;
    const name = memberName(member);
    if (name) byId.set(member.id, name);
  }
  return cards.map((card) => {
    const resolved = byId.get(card.personId);
    if (!resolved) return card;
    return { ...card, name: preferPersonName(card.name, resolved) };
  });
}

export function crewInitials(name: string): string {
  return initials(name);
}

/** Active team directory from Square. Failures keep the last good cache. */
export async function searchActiveTeamMembers(): Promise<NamedMember[]> {
  const members: NamedMember[] = [];
  let cursor: string | undefined;
  do {
    const body = await squareFetch<{ team_members?: NamedMember[]; cursor?: string }>(
      "/v2/team-members/search",
      {
        method: "POST",
        body: JSON.stringify({
          query: { filter: { status: "ACTIVE" } },
          limit: 25,
          cursor,
        }),
      },
    );
    members.push(...(body.team_members ?? []));
    cursor = body.cursor || undefined;
  } while (cursor);
  rememberTeamMembers(members);
  return members;
}

export async function attachTeamNames<T extends { personId: string; name: string }>(
  cards: readonly T[],
): Promise<T[]> {
  if (cards.length === 0) return [...cards];
  try {
    await searchActiveTeamMembers();
  } catch {
    // A missed search leaves the previous names in place.
  }
  return resolveTimecardNames(cards, cachedMembers());
}

export function labelTimecard<T extends { personId: string; name: string }>(card: T): T {
  return resolveTimecardNames([card], cachedMembers())[0] ?? card;
}
