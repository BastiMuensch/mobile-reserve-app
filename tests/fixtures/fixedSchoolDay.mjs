// Integration tests build requests relative to "today". During holidays and on
// weekends such days are correctly rejected, which used to block releases.
// Import this file first: the clock then starts at a fixed regular school day and
// keeps ticking. Values set by the database engine (createdAt) keep the real time.
const RealDate = Date;
const offset = RealDate.parse('2026-09-30T08:00:00Z') - RealDate.now();

globalThis.Date = class Date extends RealDate {
  constructor(...args) {
    if (args.length) super(...args);
    else super(RealDate.now() + offset);
  }
  static now() { return RealDate.now() + offset; }
};
