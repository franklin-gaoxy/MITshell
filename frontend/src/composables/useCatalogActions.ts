import { computed, nextTick, ref, type ComputedRef, type Ref } from 'vue'
import { folderPaths, pasteMany, snapshotProfile, validFolder } from '../core/catalog'
import { credentialKey, type KeyChange } from '../core/secrets'
import { profilesError, type Profile } from '../core/ssh'
import { usePreferences } from '../core/settings'
import type SessionCatalog from '../components/session/SessionCatalog.vue'
import type { useSSH } from './useSSH'

// 集中处理列表上的持久化操作，保存成功后再改变目录和选区。
export function useCatalogActions(ssh: ReturnType<typeof useSSH>, profiles: ComputedRef<Profile[]>,
  catalog: Ref<InstanceType<typeof SessionCatalog> | undefined>) {
  const prefs = usePreferences()
  const groups = computed(() => folderPaths(profiles.value, Array.isArray(prefs.saved.sessionFolders)
    ? prefs.saved.sessionFolders.filter(validFolder) : []))
  const folders = computed(() => groups.value.filter(validFolder))
  const directory = ref<{ parent: string; name: string; deleting?: string }>()
  const removing = ref<number[]>()
  const skipNext = ref(false)
  function requestRemove(indices: number[]) {
    ssh.error = ''
    skipNext.value = false
    if (prefs.prompt('confirmDeleteSession')) removing.value = [...indices]
    else void remove([...indices])
  }
  const editing = ref<number[]>()
  const edited = computed(() => editing.value?.map(i => profiles.value[i]))
  const copied = computed(() => ssh.copiedProfiles.length > 1 ? ssh.copiedProfiles.length + ' 个会话' : ssh.copiedProfiles[0]?.name)

  // 文件夹只占用设置里的路径，不在操作系统目录中创建文件。
  function folderDialog(parent: string, deleting?: string) {
    ssh.error = ''
    if (deleting && (profiles.value.some(p => p.group === deleting) ||
      groups.value.some(path => path.startsWith(deleting + '\\')))) {
      ssh.error = '仅可删除空文件夹，请先移出其中的会话和子文件夹。'
      return
    }
    skipNext.value = false
    const choice = { parent, name: '', deleting }
    if (deleting && !prefs.prompt('confirmDeleteFolder')) void saveFolder(choice)
    else directory.value = choice
  }
  async function saveFolder(choice = directory.value) {
    if (!choice || ssh.busy) return
    const { parent, name, deleting } = choice
    const path = parent ? parent + '\\' + name : name
    if (!deleting) {
      if (!validFolder(path) || /[\\/]/.test(name)) { ssh.error = '请填写有效的文件夹名称，完整路径不超过 253 个字符。'; return }
      if (groups.value.includes(path)) { ssh.error = '该位置已有同名文件夹'; return }
    }
    const sessionFolders = deleting ? folders.value.filter(item => item !== deleting) : [...folders.value, path]
    if (!await ssh.save({ sessionFolders, ...(deleting && skipNext.value ? { confirmDeleteFolder: false } : {}) })) return
    directory.value = undefined
    await nextTick()
    if (deleting) catalog.value?.removed()
    else catalog.value?.navigate(path)
  }

  // 副本只在当前窗口内保存公开字段，粘贴整批只写一次设置。
  function copy(items: Profile[]) {
    ssh.copiedProfiles = items.map(snapshotProfile)
    ssh.error = ''
  }
  async function paste(group: string) {
    if (!ssh.copiedProfiles.length || ssh.busy || prefs.readOnly || profilesError(prefs.saved.profiles ?? [])) return
    const copies = pasteMany(ssh.copiedProfiles, group, profiles.value)
    const indices = copies.map((_, i) => profiles.value.length + i)
    if (!await ssh.save({ profiles: [...profiles.value, ...copies] })) return
    await nextTick()
    catalog.value?.saved(indices[0], indices)
  }

  // 删除和改名共享凭据变更路径。旧版可含斜线，遇到关联键歧义时拒绝改写。
  async function commit(list: Profile[], changes: KeyChange[], silence = false) {
    const error = profilesError(list)
    if (error) { ssh.error = error; return false }
    const update = { profiles: list, sessionFolders: folders.value, ...(silence ? { confirmDeleteSession: false } : {}) }
    if (!changes.length) return ssh.save(update)
    const keys = new Set(list.map(credentialKey))
    if (keys.size !== list.length || changes.some(change => keys.has(change.from))) {
      ssh.error = '会话凭据标识冲突，请检查文件夹和名称'
      return false
    }
    return ssh.save(update, { changes })
  }
  // 每个索引对应一份独立的表单，未选中的配置不变。
  async function updateProfiles(indices: number[], items: Profile[], password = '') {
    const list = profiles.value.slice()
    const changes: KeyChange[] = []
    const modifiedAt = Date.now()
    for (const [n, index] of indices.entries()) {
      const old = list[index]
      const next = items[n]
      if (old && credentialKey(old) !== credentialKey(next)) {
        changes.push({ from: credentialKey(old), to: credentialKey(next) })
      }
      list[index] = { ...next, modifiedAt }
    }
    if (password) {
      const index = indices[0]
      const previous = profiles.value[index]
      return ssh.save({ profiles: list, sessionFolders: folders.value }, {
        index, previous: previous ? credentialKey(previous) : '', password,
      })
    }
    return commit(list, changes)
  }
  async function saveMultiple(items: Profile[]) {
    const indices = editing.value
    if (!indices || !await updateProfiles(indices, items)) return
    editing.value = undefined
    await nextTick()
    // 跨目录搜索只改公共字段时留在搜索结果内。
    if (items.every(p => p.group === items[0].group)) catalog.value?.saved(indices[0], indices)
  }
  async function remove(selected = removing.value) {
    if (!selected?.length || ssh.busy) return
    const indices = new Set(selected)
    const changes = selected.map(i => ({ from: credentialKey(profiles.value[i]), to: '' }))
    if (!await commit(profiles.value.filter((_, i) => !indices.has(i)), changes, skipNext.value)) return
    removing.value = undefined
    await nextTick()
    catalog.value?.removed()
  }
  return { groups, directory, removing, skipNext, requestRemove, editing, edited, copied, folderDialog, saveFolder, copy, paste,
    updateProfiles, saveMultiple, remove }
}
