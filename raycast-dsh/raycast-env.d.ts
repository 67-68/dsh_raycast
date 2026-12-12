/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** DSH Web URL - URL of running DeepSeek Harness Web instance */
  "dshHost": string,
  /** Default Preset - Default preset for new sessions (e.g. standard, architect, code) */
  "agentPreset": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `new-chat` command */
  export type NewChat = ExtensionPreferences & {}
  /** Preferences accessible in the `search-chat` command */
  export type SearchChat = ExtensionPreferences & {}
  /** Preferences accessible in the `open-last-chat` command */
  export type OpenLastChat = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `new-chat` command */
  export type NewChat = {}
  /** Arguments passed to the `search-chat` command */
  export type SearchChat = {}
  /** Arguments passed to the `open-last-chat` command */
  export type OpenLastChat = {}
}

