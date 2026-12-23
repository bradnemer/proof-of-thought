# OpenTimestamps test files

- `hello-world.txt.ots` is the example proof from the OpenTimestamps client
  (https://github.com/opentimestamps/opentimestamps-client, `examples/`). It
  anchors the SHA-256 of `Hello World!\n` in Bitcoin block 358391. The tests
  check it against that block's real header, which is in `test/ots.test.js`.
- `mock.js` stands in for a calendar and a block explorer. Its blocks are mined
  at the lowest difficulty, so real checks reject them, as they should.
