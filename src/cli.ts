#!/usr/bin/env node
import { supportsNode } from "./node-runtime.js";

if (supportsNode("create-fungi-app")) await import("./run-cli.js");
else process.exitCode = 1;
