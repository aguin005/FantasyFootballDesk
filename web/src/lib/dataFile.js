/**
 * The published data file, written by the refresh and read by the app.
 *
 * A phone can open the build it saved on an earlier visit, so that build may
 * meet data from a newer refresh. Added fields are fine. When a change would
 * break a build already on phones, rename this file in the same commit, to
 * dashboard-2.json say. An older build then finds nothing under the old name,
 * keeps its last copy on screen, and reloads once for the new build.
 */
export const DATA_FILE = 'dashboard.json'
