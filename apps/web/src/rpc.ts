import { withAccessToken } from "./access-token";
import { RpcClient, RPC_STREAM_PATH } from "@ragents/rpc-client";
import { fetchEventStream } from "@ragents/rpc-client/event-source";

/** The page's single client; the event stream opens with the first subscription. */
export const rpc = new RpcClient({ fetch: (input, init) => input === RPC_STREAM_PATH
  ? fetchEventStream(withAccessToken(input), init?.signal)
  : fetch(input, init) });
