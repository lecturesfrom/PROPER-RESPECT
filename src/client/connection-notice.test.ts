import { expect, it } from "vitest";
import { connectionNotice, type Connection } from "./connection-notice";

const connection = (state: Partial<Connection> = {}): Connection => ({ isWebSocketConnected: false, hasEverConnected: true, inflightMutations: 0, inflightActions: 0, ...state });

it("says nothing while connected, also with a save on its way", () => {
  expect([connectionNotice(connection({ isWebSocketConnected: true })), connectionNotice(connection({ isWebSocketConnected: true, inflightMutations: 1 }))]).toEqual([null, null]);
});

it("tells a page that never got through from one that lost its connection, and says when a change is waiting", () => {
  expect(connectionNotice(connection({ hasEverConnected: false }))).toMatch(/^Still trying to reach Proper Respect\./);
  expect(connectionNotice(connection())).toMatch(/^No connection\. Everything you saved is safe\./);
  expect(connectionNotice(connection({ inflightMutations: 1 }))).toContain("Your last change is waiting in this tab");
});

it("never promises that a running step goes through: it isn't sent again, so its end isn't known", () => {
  for (const running of [{ inflightActions: 1 }, { inflightActions: 1, inflightMutations: 1 }]) {
    expect(connectionNotice(connection(running))).toBe("No connection. Something was still running, and it may not have finished. Check it when you're back online.");
  }
});
