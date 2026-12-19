import assert from "node:assert/strict";
import process from "node:process";
import { test } from "node:test";
import {
  signalProcess,
  signalProcessGroup,
} from "../src/signal-process-group.ts";

test("refuses every id that could signal more than one group, without signalling", (t) => {
  const kill = t.mock.method(process, "kill", () => true);
  for (const id of [
    1,
    0,
    -1,
    -2,
    Number.NaN,
    Number(""),
    Infinity,
    1.5,
    2147483648,
    process.pid,
  ])
    assert.throws(() => signalProcessGroup(id, "SIGTERM"), RangeError);
  assert.equal(kill.mock.callCount(), 0);
});

test("negates a valid group id once", (t) => {
  const kill = t.mock.method(process, "kill", () => true);
  signalProcessGroup(4242, "SIGKILL");
  assert.deepEqual(kill.mock.calls[0].arguments, [-4242, "SIGKILL"]);
});

test("a single process is checked before delivery", (t) => {
  const kill = t.mock.method(process, "kill", () => true);
  for (const id of [1, 0, -1, 1.5, NaN, 2147483648])
    assert.throws(() => signalProcess(id, "SIGTERM"));
  signalProcess(4242, 0);
  assert.equal(kill.mock.callCount(), 1);
  assert.deepEqual(kill.mock.calls[0].arguments, [4242, 0]);
});
