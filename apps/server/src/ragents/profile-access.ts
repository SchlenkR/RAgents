import { createAccessContext, type AccessContext } from "@ragents/engine";
import { configuredAnonymousUser, configuredUsers } from "../config-file.js";

export const profileAccessFor = (userId: string | null): AccessContext => {
  const users = configuredUsers();
  const anonymousUser = configuredAnonymousUser();
  const anonymous = users === undefined && (userId === null || userId === anonymousUser?.id);
  const user = anonymous ? anonymousUser : users?.find((entry) => entry.id === userId);
  return createAccessContext({
    enabled: !anonymous,
    user: user ? {
      id: user.id,
      label: user.label,
      rights: user.rights,
      ...(user.startEntries ? { startEntries: user.startEntries } : {}),
    } : null,
  });
};
