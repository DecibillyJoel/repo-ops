import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { formatTag, parseConfiguredTag } from "../scripts/versions.mjs";

const versionArb = fc
  .tuple(fc.nat(100000), fc.nat(100000), fc.nat(100000))
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

test("parseConfiguredTag inverts formatTag", () => {
  fc.assert(
    fc.property(versionArb, (version) => {
      const tagFormat = "release-{version}";
      assert.equal(parseConfiguredTag(tagFormat, formatTag(tagFormat, version)), version);
    }),
  );
});
