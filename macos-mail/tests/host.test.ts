import { assert, createTestHost, test } from "fuyu-plugin/testing";
import { messagesV1 } from "fuyu-plugin/services";
import { METHODS, TOPICS, type MailPluginState } from "../src/protocol.ts";

test("host starts cleanly, updates config, and sends test notifications via messages/v1", async (t) => {
  const notified: unknown[] = [];
  const host = await createTestHost({
    data: {
      "config.json": {
        pollIntervalSec: 0,
        sourceMode: "sqlite",
        notifyNewMail: true,
        notifyDurationSec: 10,
        barStyle: "when_unread",
        maxMessages: 20,
        mutedAccountIds: [],
      },
    },
    services: [
      [
        messagesV1,
        {
          sources: () => ({ sources: [] }),
          notify: (notice: unknown) => {
            notified.push(notice);
            return { shown: true, receivedAt: Date.now() };
          },
          clear: () => ({ ok: true }),
        },
      ],
    ],
  });
  t.after(() => host.stop());

  await host.idle();
  host.expectStatus("running");

  const initial = (await host.call(METHODS.getState)) as MailPluginState;
  assert.equal(initial.config.pollIntervalSec, 0);
  assert.ok(host.published.some((msg) => msg.topic === TOPICS.state));

  const testRes = (await host.call(METHODS.sendTestNotice)) as { shown: boolean };
  assert.equal(testRes.shown, true);
  assert.equal(notified.length, 1);

  const updated = (await host.call(METHODS.updateConfig, {
    barStyle: "always",
    notifyDurationSec: 15,
  })) as MailPluginState;
  assert.equal(updated.config.barStyle, "always");
  assert.equal(updated.config.notifyDurationSec, 15);
});
