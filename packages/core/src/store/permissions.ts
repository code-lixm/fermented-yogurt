/**
 * What Fermented Yogurt may use. unknown: not asked yet. restricted: the Mac is managed by an organisation, which decides.
 * asked: notifications only, requested already (this bridge does not read the person's answer).
 */
export type Access = 'granted' | 'denied' | 'unknown' | 'restricted' | 'asked'
/** accessibility: optional, for names from calls (callNames): who is talking in Zoom, Meet and Teams */
export type PermissionKind = 'mic' | 'systemAudio' | 'calendar' | 'notifications' | 'accessibility'
export type PermissionStatus = Record<PermissionKind, Access>
export const PERMISSION_KINDS: PermissionKind[] = ['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility']
