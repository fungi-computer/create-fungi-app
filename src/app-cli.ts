#!/usr/bin/env node
import { supportsNode } from "./node-runtime.js";

if (supportsNode("fungi-app")) await import("./run-app-cli.js");
else process.exitCode = 1;
