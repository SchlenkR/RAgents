import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { QuasselProvider, type QuasselButtonProps, type QuasselComponents, type QuasselPopoverContentProps, type QuasselToggleProps, type TimestampOptions } from "@schlenkr/quassel";
import { appearanceChoices, defaultAppearance, isAppearanceValue, type AppearanceValues } from "../appearance-options";
import type { RunUrlResolver } from "../PluginRegistry";
import { useNoNativeTitles } from "../ui/native-title";
import { Button, Card, ImagePreviewGroup, Popover, PopoverContent, StopButton, Toggle } from "../ui";

/** quassel's pop-outs (tool call details) keep its own marker, so ui/quassel.css can style their contents. */
function QuasselPopoverContent({ portalContainer, ...props }: QuasselPopoverContentProps) {
  const root = useNoNativeTitles();
  return <PopoverContent container={portalContainer} data-quassel-popover="" ref={root} {...props} />;
}

function QuasselButton({ title, ...props }: QuasselButtonProps) {
  return <Button aria-description={title} {...props} />;
}

function QuasselToggle({ title, ...props }: QuasselToggleProps) {
  return <Toggle {...props} aria-label={title ?? props["aria-label"]} />;
}

const components: QuasselComponents = { Button: QuasselButton, Toggle: QuasselToggle, Card, StopButton, Popover, PopoverContent: QuasselPopoverContent };

/** Long code lines wrap in every chat; a narrow chat would otherwise cut them off without a visible scrollbar. */
export const chatCodeBlocks = { wrap: true } as const;

const timestampKeys = ["timestampAlign", "timestampGap", "timestampIndent"] as const;
type TimestampLooks = Pick<AppearanceValues, typeof timestampKeys[number]>;

export function chatTimestampOptions(_layout: "regular" | "compact", looks: TimestampLooks = defaultAppearance): TimestampOptions {
  return {
    position: "above", locale: navigator.language, showDaySeparators: true,
    align: looks.timestampAlign === "left" ? "start" : "end",
    gap: Number(looks.timestampGap), indent: Number(looks.timestampIndent),
  };
}

// The host and sandboxed mini-apps share the same root attributes, but only the host has a settings store.
export function useChatTimestampOptions() {
  const [looks, setLooks] = useState<TimestampLooks>(defaultAppearance);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const read = <Id extends typeof timestampKeys[number]>(id: Id) => {
      const value = root.getAttribute(`data-${appearanceChoices[id].attribute}`) ?? defaultAppearance[id];
      if (!isAppearanceValue(id, value)) throw new Error(`Invalid ${id}: ${value}`);
      return value;
    };
    const update = () => setLooks({ timestampAlign: read("timestampAlign"), timestampGap: read("timestampGap"), timestampIndent: read("timestampIndent") });
    const observer = new MutationObserver(update);
    observer.observe(root, { attributeFilter: timestampKeys.map((id) => `data-${appearanceChoices[id].attribute}`) });
    update();
    return () => observer.disconnect();
  }, []);
  return useMemo(() => (layout: "regular" | "compact") => chatTimestampOptions(layout, looks), [looks]);
}

const allowRunLinks = (url: string): boolean => /^flow:(actor|input|turn|subscription|action|artifact)\/.+/.test(url);

/** Every chat building block below renders with the host's UI primitives and keeps the links into a run. */
export function QuasselHost({ children }: { children: ReactNode }) {
  return <QuasselProvider allowUrl={allowRunLinks} components={components}><ImagePreviewGroup>{children}</ImagePreviewGroup></QuasselProvider>;
}

/** Inside a run, Markdown addresses go through the profile's resolver for that run; without one they stay as written. */
export function RunUrls({ children, resolve, runId }: { children: ReactNode; resolve: RunUrlResolver | undefined; runId: string }) {
  const resolveUrl = useMemo(() => resolve && ((url: string) => resolve(runId, url)), [resolve, runId]);
  return <QuasselProvider resolveUrl={resolveUrl}>{children}</QuasselProvider>;
}
