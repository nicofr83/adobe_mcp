/**
 * Refuses a filter this server does not know, instead of ignoring it.
 *
 * The MCP SDK builds a non-strict object from the shape, so zod silently STRIPS
 * an unknown key. A client asking a server that predates `inImage` for text
 * inside photos therefore gets no filter at all and the whole library back —
 * 42 913 rows presented as matches. Observed, not hypothetical: that is what the
 * server running during this session answered.
 *
 * Same principle as a term that strips to nothing: a filter the caller asked for
 * must narrow, or fail loudly. It must never disappear.
 */
export function rejectUnknownFilters(args: object, shape: object, tool: string): string | null {
  const unknown = Object.keys(args).filter((k) => !(k in shape));
  if (unknown.length === 0) return null;
  return (
    `${tool} does not support: ${unknown.join(', ')}. This server is older than the client ` +
    `asking. Known filters: ${Object.keys(shape).join(', ')}.`
  );
}
