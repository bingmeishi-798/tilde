// The Tilde client core's utility process (packages/core): Main starts it and hands it each window's channel.
import { startCoreUtility, type ParentPort } from "@tilde/core/node";

startCoreUtility(process.parentPort as unknown as ParentPort);
