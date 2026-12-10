// SUper's Cloud Functions. Each area lives in its own file; this file only lists what is deployed,
// under the same names as always (a function's name is its deployed identity: renaming one here
// would delete the live function and create a new one).
//   core.ts               setup, server texts, error reporting, rate limits, guards, notifications
//   accounts.ts           sign-up, username, terms, account deletion and restore
//   people.ts             privacy, blocking, contacts, the people finder, branches, profile
//   clubs.ts              clubs: submission, joining, officers, roles, settings, archive
//   club-standing.ts      the SU events-per-semester standing and club budgets
//   events.ts             events: submission, edits, cancellation, status, reminders, albums, reports
//   event-registration.ts registering, waitlist, +1s, teams, applications, check-in, door QR
//   insights.ts           attendance insights and event ratings
//   community.ts          posts, comments, Looking for, follows, mentions, counters, trending, reports
//   search.ts             search terms on clubs, events and people
//   moderation.ts         AI text and image screening, the blocklist, upload checks, thumbnails
//   telegram.ts           the Telegram bot (notifications, digest, linking) and Telegram sign-in
//   su.ts            SU: the Telegram bot and Mini App students use before SUper launches
//   usage.ts              first-party usage counts for Admin → Usage
//   admin.ts              the Admin portal's callables (and student feedback)

export {
  acceptTerms,
  claimUsername,
  requestDeletion,
  restoreAccount,
  purgeDeletedAccounts,
  onUserUpdate,
  initAccount,
} from './accounts';
export {
  adminSetGrade,
  updatePrivacy,
  blockUser,
  unblockUser,
  sendContactRequest,
  respondContactRequest,
  withdrawContactRequest,
  removeContact,
  getRelationship,
  listContacts,
  findPeople,
  updateProfile,
} from './people';
export {
  cleanupZombieProjects,
  archiveProject,
  deleteProject,
  restoreProject,
  adminUpdateClub,
  requestOfficialClub,
  adminDecideOfficialClub,
  submitProject,
  joinProject,
  leaveProject,
  onMemberWrite,
  onClubPostWrite,
  decideRoleApplication,
  updateMember,
  updateProjectSettings,
  editProject,
  suggestClubs,
} from './clubs';
export {
  getClubStanding,
  adminClubTracker,
  addBudgetLine,
  withdrawBudgetLine,
  listClubBudget,
  adminBudgetQueue,
  adminDecideBudgetLine,
} from './club-standing';
export {
  warmEventFunctions,
  updateEventStatuses,
  getActivityRecord,
  addEventPhoto,
  deleteEventPhoto,
  saveEventReport,
  onEventUpdate,
  sendEventReminders,
  submitEvent,
  editEvent,
  cancelEvent,
  respondCoHostInvite,
} from './events';
export {
  joinEvent,
  leaveEvent,
  getWaitlistPositions,
  setEventGuest,
  getEventGoing,
  getEventsGoing,
  eventInvites,
  eventTeam,
  checkInTicket,
  getEventAttendees,
  decideEventApplication,
  markAttendee,
  getDoorSecret,
  doorCheckIn,
  onAttendeeWrite,
} from './event-registration';
export {
  getEventInsights,
  getProjectInsights,
  adminInsightsOverview,
  rateEvent,
  reportEventRating,
  adminModerateRating,
} from './insights';
export {
  decideCollabApplicant,
  onApplicantCreate,
  cascadeDeleteComments,
  onPostVote,
  onCommentVote,
  onCommentCount,
  onApplicantCount,
  recountPostCounters,
  toggleFollow,
  recalculateTrendingScores,
  reportContent,
  onReportCreate,
  createPost,
  editPost,
  deletePost,
  editComment,
  deleteComment,
  closeCollab,
  expireCollabs,
  createComment,
  applyToCollab,
} from './community';
export {
  indexProjectSearch,
  indexEventSearch,
  indexUserSearch,
} from './search';
export {
  generateThumbnails,
} from './moderation';
export {
  onNotificationRead,
  createTelegramLink,
  unlinkTelegram,
  confirmTelegramLink,
  telegramWebhook,
  sendQueuedTelegram,
  updateNotificationSettings,
  sendWeeklyDigest,
  onNotificationCreated,
  getTelegramLoginUrl,
  signInWithTelegram,
} from './telegram';
export { suApi, suTick } from './su';
export {
  logUsage,
  adminUsageStats,
} from './usage';
export {
  submitFeedback,
  adminDecideSubmission,
  suspendUser,
  unsuspendUser,
  setUserRole,
  adminModerateContent,
  adminHandleFeedback,
  adminUpdateTaxonomy,
  adminSetConfig,
  adminLegal,
  adminCreateAnnouncement,
  adminEndAnnouncement,
} from './admin';
