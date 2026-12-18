import type { DocumentSection, RunDocument } from "./DocumentViewer";

export interface DocumentLibrary {
  sections: DocumentSection[];
  /** Documents the list leaves out, by id, so that a chat card still opens what it showed. */
  unlisted: ReadonlyMap<string, RunDocument>;
}

const identityOf = (document: RunDocument): string => document.contentUrl !== undefined
  ? `file:${new URL(document.contentUrl, "http://localhost").pathname}`
  : `text:${document.title}`;

/** The last one of each identity, at its own position. */
const latestOf = (documents: readonly RunDocument[]): RunDocument[] => {
  const latest = new Map(documents.map((document) => [identityOf(document), document]));
  return documents.filter((document) => latest.get(identityOf(document)) === document);
};

/** Lists every document once: an earlier section wins over a later one, within a section the newest showing wins. */
export const documentLibrary = (sections: readonly DocumentSection[], withheld: readonly RunDocument[] = []): DocumentLibrary => {
  const listed = new Map<string, RunDocument>();
  const unique = sections.flatMap((section) => {
    const documents = latestOf(section.documents).filter((document) => !listed.has(identityOf(document)));
    for (const document of documents) listed.set(identityOf(document), document);
    return documents.length > 0 ? [{ ...section, documents }] : [];
  });
  const kept = new Set(listed.values());
  const unlisted = [...sections.flatMap((section) => section.documents), ...withheld].filter((document) => !kept.has(document));
  return {
    sections: unique,
    unlisted: new Map(unlisted.map((document) => [document.id, document.contentUrl === undefined ? document : { ...listed.get(identityOf(document)), ...document }])),
  };
};
