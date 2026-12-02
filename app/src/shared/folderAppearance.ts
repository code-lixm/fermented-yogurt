import { msg } from './i18n'
import {
  DEFAULT_FOLDER_APPEARANCE,
  isFolderAppearance,
  isFolderColor,
  isFolderIcon,
  type FolderAppearance,
  type FolderColor,
  type FolderIconId,
} from '@fermented-yogurt/core/shared/folderAppearance'

export const FOLDER_ICONS = {
  folder: msg('Folder'), star: msg('Star'), heart: msg('Heart'), flag: msg('Flag'), bookmark: msg('Bookmark'),
  briefcase: msg('Briefcase'), users: msg('People'), handshake: msg('Handshake'), message: msg('Conversation'),
  video: msg('Video'), calendar: msg('Calendar'), clock: msg('Clock'), target: msg('Target'), lightbulb: msg('Idea'),
  rocket: msg('Rocket'), code: msg('Code'), palette: msg('Palette'), megaphone: msg('Megaphone'),
  graduation: msg('Graduation cap'), book: msg('Book'), flask: msg('Flask'), coffee: msg('Coffee'), house: msg('House'), plane: msg('Plane'),
} as const

export const FOLDER_COLORS = {
  default: msg('Default'), violet: msg('Purple'), blue: msg('Blue'), teal: msg('Teal'), green: msg('Green'),
  amber: msg('Amber'), orange: msg('Orange'), rose: msg('Pink'),
} as const

export { DEFAULT_FOLDER_APPEARANCE, isFolderAppearance, isFolderColor, isFolderIcon }
export type { FolderAppearance, FolderColor, FolderIconId }
