#!/usr/bin/env node
import { supportsHost } from "./node-runtime.js";

if (supportsHost("create-fungi-app")) await import("./run-cli.js");
else process.exitCode = 1;
