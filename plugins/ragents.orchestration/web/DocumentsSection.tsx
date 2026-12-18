import { runActorFrom, runViewFrom, type RunArtifact } from "@ragents/web/run-view";
import { formatBytes } from "@ragents/web/lib/format";
import type { CardSectionContext, SessionNavigation } from "@ragents/web/PluginRegistry";
import { InteractiveItem, SectionLabel } from "@ragents/web/ui";

const openDocument = (navigation: SessionNavigation, artifact: RunArtifact) => {
  if (navigation.revealEntity({ type: "artifact", id: artifact.id })) return;
  throw new Error(`No plugin can show the document ${artifact.title}`);
};

export function DocumentsSection({ actor, navigation, session }: CardSectionContext) {
  const view = runViewFrom(session.runView);
  if (!view) return null;
  const actorId = runActorFrom(actor).id;
  const documents = view.artifacts.filter((artifact) => artifact.createdBy === actorId);
  if (documents.length === 0) return null;

  return (
    <section className="grid gap-2">
      <SectionLabel>
        <span>Documents</span>
        <small>{documents.length}</small>
      </SectionLabel>
      <ul className="entry-list">
        {documents.map((artifact) => (
          <li key={artifact.id}>
            <InteractiveItem className="grid w-full gap-0.5 px-2 text-left"
              onClick={() => openDocument(navigation, artifact)} type="button">
              <strong className="whitespace-normal wrap-anywhere text-sm" aria-label={artifact.title}>{artifact.title}</strong>
              <small className="text-sm text-muted-foreground">{formatBytes(artifact.size)} - {artifact.mediaType}</small>
            </InteractiveItem>
          </li>
        ))}
      </ul>
    </section>
  );
}
