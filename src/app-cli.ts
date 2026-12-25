#!/usr/bin/env node
import { supportsHost } from "./node-runtime.js";

if (supportsHost("fungi-app")) await import("./run-app-cli.js");
else process.exitCode = 1;
