/** What other workspace packages (the console's browser tests) may use from the API. */
export { createApp, systemClock, type AppDeps, type Clock } from "./app";
export { openDatabase, type Database } from "./db";
export { loadFixtures, resetFixtures, type FixtureOptions } from "./fixtures";
export { GatewayUnavailableError, type Gateway } from "./gateway";
export { readOutbox } from "./mailer";
