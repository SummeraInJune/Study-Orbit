// Presentation-only visibility rules for courses and assignments. Kept free of
// Electron imports so the filtering and catalog can run in Node tests.
//
// Hidden entries are local display preferences: the store keeps every raw
// record and syncing/merging/retention continue to work on unfiltered data.

const { normalizeVisibility } = require("./desktop-settings");

function visibilitySets(visibility) {
  const normalized = normalizeVisibility(visibility);
  return {
    courses: new Set(normalized.hiddenCourseIds),
    assignments: new Set(normalized.hiddenAssignmentIds),
  };
}

function isCourseHidden(course, sets) {
  return Boolean(course && typeof course.id === "string" && sets.courses.has(course.id));
}

function isAssignmentVisible(item, sets) {
  if (!item) return false;
  if (typeof item.courseId === "string" && sets.courses.has(item.courseId)) return false;
  if (typeof item.id === "string" && sets.assignments.has(item.id)) return false;
  return true;
}

function filterCourses(courses, visibility) {
  const sets = visibilitySets(visibility);
  return (Array.isArray(courses) ? courses : []).filter((course) => !isCourseHidden(course, sets));
}

function filterAssignments(items, visibility, courseId = null) {
  const sets = visibilitySets(visibility);
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (courseId && item?.courseId !== courseId) return false;
    return isAssignmentVisible(item, sets);
  });
}

// One source for the management panel: every known course and assignment plus
// a stub row for a hidden id whose cached record was already evicted. Stubs let
// the user undo a hide even after a cache cleanup.
function buildVisibilityCatalog(courses, assignments, visibility) {
  const normalized = normalizeVisibility(visibility);
  const hiddenCourses = new Set(normalized.hiddenCourseIds);
  const hiddenAssignments = new Set(normalized.hiddenAssignmentIds);
  const courseList = Array.isArray(courses) ? courses : [];
  const assignmentList = Array.isArray(assignments) ? assignments : [];
  const knownCourseIds = new Set(courseList.map((course) => course.id));
  const knownAssignmentIds = new Set(assignmentList.map((item) => item.id));

  const courseRows = courseList.map((course) => ({
    id: course.id,
    title: course.title || "",
    hidden: hiddenCourses.has(course.id),
    missing: false,
  }));
  for (const id of normalized.hiddenCourseIds) {
    if (knownCourseIds.has(id)) continue;
    courseRows.push({ id, title: "", hidden: true, missing: true });
  }

  const assignmentRows = assignmentList.map((item) => {
    const hiddenByCourse = hiddenCourses.has(item.courseId);
    const hiddenDirectly = hiddenAssignments.has(item.id);
    return {
      id: item.id,
      title: item.title || "",
      courseId: item.courseId || null,
      courseName: item.courseName || "",
      status: item.status || "",
      deadline: item.deadline || null,
      hidden: hiddenByCourse || hiddenDirectly,
      hiddenByCourse,
      hiddenDirectly,
      missing: false,
    };
  });
  for (const id of normalized.hiddenAssignmentIds) {
    if (knownAssignmentIds.has(id)) continue;
    assignmentRows.push({
      id,
      title: "",
      courseId: null,
      courseName: "",
      status: "",
      deadline: null,
      hidden: true,
      hiddenByCourse: false,
      hiddenDirectly: true,
      missing: true,
    });
  }

  return {
    courses: courseRows,
    assignments: assignmentRows,
    hiddenCourseCount: courseRows.filter((row) => row.hidden).length,
    hiddenDirectAssignmentCount: assignmentRows.filter((row) => row.hiddenDirectly).length,
    hiddenTotalCount: courseRows.filter((row) => row.hidden).length
      + assignmentRows.filter((row) => row.hidden).length,
  };
}

module.exports = {
  visibilitySets,
  isCourseHidden,
  isAssignmentVisible,
  filterCourses,
  filterAssignments,
  buildVisibilityCatalog,
};
