package local.tilde.android.tasks.data

import local.tilde.android.tasks.TaskGroup
import local.tilde.android.tasks.orderedGroups

/** The listed tasks in the core's sections. */
fun TaskDataState.orderedGroups(labelId: String? = null): List<TaskGroup> =
    orderedGroups(snapshot.tasks, labelId, sections)
