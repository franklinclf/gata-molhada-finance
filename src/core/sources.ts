/** The source fed by card statements the owner uploads as PDF files. It has no adapter: nothing reads it on a schedule. */
export const PDF_SOURCE = 'pdf';

/** Sources the owner feeds by hand, with no adapter. They are never retired at boot, so their records stay live and cannot be purged by mistake. */
export const MANUAL_IMPORT_SOURCES: readonly string[] = [PDF_SOURCE];

/** The source read through the AUVP Financeiro API, which aggregates the owner's Pluggy items. */
export const AUVP_SOURCE = 'auvp';

/** Setting that holds the notes a source gave about connections that need the owner (JSON array of texts). Replaced at every read. */
export const connectionIssuesKey = (sourceId: string): string => `connection_issues:${sourceId}`;
