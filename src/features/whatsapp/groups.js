/** Group details from WhatsApp, cut down to what the chat picker shows. The community shell itself holds no messages. */
export function toGroups(metadata) {
  const names = new Map(metadata.map((g) => [g.id, g.subject]))
  return metadata
    .filter((g) => !g.isCommunity)
    .map((g) => ({
      id: g.id,
      name: g.isCommunityAnnounce ? `${g.subject} - Announcements` : g.subject,
      community: g.linkedParent ? names.get(g.linkedParent) ?? null : null,
    }))
}
