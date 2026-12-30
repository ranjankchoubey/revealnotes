import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Unmount React trees between tests (Testing Library only does this itself with test globals).
afterEach(() => cleanup());
