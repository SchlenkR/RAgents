import { readFile } from "node:fs/promises";
import path from "node:path";
import { ContentEncoding, MessageAttachmentKind, type Message, type MessageAttachment } from "@microsoft/agent-host-protocol";
import type { Prompt, PromptAttachment } from "./backend.ts";
import { pathOf, type Files } from "./files.ts";

const IMAGE_TYPES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

const attachmentsOf = async (attachment: MessageAttachment, files: Files): Promise<PromptAttachment[]> => {
  const name = attachment.label;
  switch (attachment.type) {
    case MessageAttachmentKind.Simple: return attachment.modelRepresentation ? [{ kind: "text", name, text: attachment.modelRepresentation }] : [];
    case MessageAttachmentKind.EmbeddedResource: {
      const data = Buffer.from(attachment.data, "base64");
      return [attachment.contentType.startsWith("text/") ? { kind: "text", name, text: data.toString() } : { kind: "data", name, mediaType: attachment.contentType, data }];
    }
    case MessageAttachmentKind.Resource: {
      const image = attachment.displayKind === "image" || attachment.contentType?.startsWith("image/");
      if (!attachment.uri.startsWith("file:")) {
        const { data } = await files.read({ channel: "ahp-root://", uri: attachment.uri, encoding: ContentEncoding.Base64 });
        return [{ kind: "data", name, mediaType: attachment.contentType ?? "application/octet-stream", data: Buffer.from(data, "base64") }];
      }
      const file = pathOf(attachment.uri);
      const mediaType = attachment.contentType ?? IMAGE_TYPES[path.extname(file).toLowerCase()];
      if (image && mediaType) return [{ kind: "data", name, mediaType, data: await readFile(file) }];
      const range = attachment.selection?.range;
      return [{ kind: "file", name, path: file, ...range ? { lines: [range.start.line + 1, range.end.line + 1] as const } : {} }];
    }
    default: throw new Error(`The attachment ${name} cannot be sent to this agent.`);
  }
};

export const promptOf = async (id: string, message: Message, files: Files): Promise<Prompt> => ({
  id, text: message.text, attachments: (await Promise.all((message.attachments ?? []).map((attachment) => attachmentsOf(attachment, files)))).flat(),
  ...message.model ? { model: message.model.id } : {},
});
