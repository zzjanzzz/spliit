/* Shared by the offline form and the service worker. Photos stay in IndexedDB. */
self.SpliitOffline = (() => {
  let connection

  function database() {
    connection ??= new Promise((resolve, reject) => {
      const open = indexedDB.open('spliit-offline-expenses', 1)
      open.onupgradeneeded = () => {
        open.result.createObjectStore('groups', { keyPath: 'id' })
        const drafts = open.result.createObjectStore('drafts', {
          keyPath: 'id',
        })
        drafts.createIndex('groupId', 'groupId')
      }
      open.onsuccess = () => {
        const db = open.result
        db.onversionchange = () => {
          db.close()
          connection = undefined
        }
        resolve(db)
      }
      open.onerror = () => {
        connection = undefined
        reject(open.error)
      }
    })
    return connection
  }

  async function transaction(stores, mode, action) {
    const db = await database()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode)
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error)
      let result
      action(tx, (value) => {
        result = value
      })
    })
  }

  function readAll(store) {
    return transaction(store, 'readonly', (tx, result) => {
      const read = tx.objectStore(store).getAll()
      read.onsuccess = () => result(read.result)
    })
  }

  function readGroup(id) {
    return transaction('groups', 'readonly', (tx, result) => {
      const read = tx.objectStore('groups').get(id)
      read.onsuccess = () => result(read.result)
    })
  }

  function saveGroup(group, refreshOnly = false) {
    return transaction('groups', 'readwrite', (tx, result) => {
      const groups = tx.objectStore('groups')
      const read = groups.get(group.id)
      read.onsuccess = () => {
        const current = read.result
        if (refreshOnly && !current?.history) return result(false)
        if (
          current?.history &&
          (!group.history || current.history.syncedAt > group.history.syncedAt)
        )
          return result(false)
        groups.put(group)
        result(true)
      }
    })
  }

  function forgetGroup(groupId) {
    return transaction(['groups', 'drafts'], 'readwrite', (tx, result) => {
      const pending = tx.objectStore('drafts').index('groupId').getKey(groupId)
      pending.onsuccess = () => {
        if (pending.result !== undefined) return result(false)
        tx.objectStore('groups').delete(groupId)
        result(true)
      }
    })
  }

  function clearHistory(groupId, unavailable = false) {
    return transaction('groups', 'readwrite', (tx, result) => {
      const groups = tx.objectStore('groups')
      const read = groups.get(groupId)
      read.onsuccess = () => {
        const group = read.result
        if (
          !group ||
          (!group.history && (!unavailable || group.historyUnavailable))
        )
          return result(false)
        delete group.history
        group.historyUnavailable = unavailable || group.historyUnavailable
        groups.put(group)
        result(true)
      }
    })
  }

  function saveDraft(draft, replaces) {
    return transaction(['groups', 'drafts'], 'readwrite', (tx, result) => {
      const group = tx.objectStore('groups').getKey(draft.groupId)
      const drafts = tx.objectStore('drafts')
      const save = () => {
        drafts.add(draft)
        result(true)
      }
      group.onsuccess = () => {
        if (group.result === undefined) return result(false)
        if (!replaces) return save()
        const previous = drafts.get(replaces)
        previous.onsuccess = () => {
          if (
            previous.result?.groupId !== draft.groupId ||
            (previous.result.attempted && !previous.result.error)
          )
            return result(false)
          drafts.delete(replaces)
          save()
        }
      }
    })
  }

  function discardDraft(id) {
    return transaction('drafts', 'readwrite', (tx, result) => {
      const drafts = tx.objectStore('drafts')
      const pending = drafts.get(id)
      pending.onsuccess = () => {
        const draft = pending.result
        // Once a write might have reached the server, keep retrying with the
        // same id until it acknowledges the write or definitively rejects it.
        if (draft?.attempted && !draft.error) return result(false)
        drafts.delete(id)
        result(true)
      }
    })
  }

  function claimDraft(id) {
    return transaction('drafts', 'readwrite', (tx, result) => {
      const drafts = tx.objectStore('drafts')
      const pending = drafts.get(id)
      pending.onsuccess = () => {
        const draft = pending.result
        const now = Date.now()
        if (
          !draft ||
          draft.error ||
          draft.retryAt > now ||
          draft.leaseUntil > now
        )
          return
        draft.attempted = true
        draft.leaseUntil = now + 60_000
        draft.leaseId = crypto.randomUUID()
        drafts.put(draft)
        result(draft)
      }
    })
  }

  function saveClaim(draft, outcome) {
    return transaction('drafts', 'readwrite', (tx, result) => {
      const drafts = tx.objectStore('drafts')
      const current = drafts.get(draft.id)
      current.onsuccess = () => {
        if (current.result?.leaseId !== draft.leaseId) return result(false)
        if (outcome === 'synced') {
          drafts.delete(draft.id)
        } else {
          const record = { ...draft }
          if (outcome) {
            delete record.leaseId
            delete record.leaseUntil
          }
          drafts.put(record)
        }
        result(true)
      }
    })
  }

  async function request(url, init) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 25_000)
    try {
      const response = await fetch(url, {
        ...init,
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      })
      const data = await response.json().catch(() => null)
      return { status: response.status, data }
    } finally {
      clearTimeout(timeout)
    }
  }

  async function downloadGroup(groupId) {
    const { status, data } = await request(
      `/api/offline-expenses/${encodeURIComponent(groupId)}?history=1`,
    )
    if (status === 410 && data?.error === 'groupUnavailable') return null
    if (
      status !== 200 ||
      data?.id !== groupId ||
      !Array.isArray(data.participants)
    )
      throw new Error('Group unavailable')
    return data
  }

  async function sendDraft(draft) {
    const groupId = encodeURIComponent(draft.groupId)
    if (draft.photo && !draft.document) {
      const { status, data } = await request(
        `/api/expense-documents/${groupId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': draft.photo.type },
          body: draft.photo,
        },
      )
      if (status === 404) return { error: 'uploadDisabled' }
      if ([400, 413, 415].includes(status)) return { error: 'invalidPhoto' }
      if (status !== 201 || !data?.url) return { retry: true }
      draft.document = data
      if (!(await saveClaim(draft))) return {}
    }

    const { status, data } = await request(`/api/offline-expenses/${groupId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: draft.id,
        kind: draft.kind,
        expense: draft.expense,
        document: draft.document,
      }),
    })
    if (status === 200 && data?.synced) return { synced: true }
    if (status === 409 && data?.error === 'upload' && draft.photo) {
      // The pending upload expired before the form was submitted. Keep the
      // original local photo and send it again on the next attempt.
      delete draft.document
      return { retry: true }
    }
    if ([400, 404, 409, 413, 415].includes(status) && data?.error)
      return { error: data.error }
    return { retry: true }
  }

  async function sync(notify) {
    if (self.navigator.onLine === false) return
    const drafts = await readAll('drafts')
    for (const { id } of drafts.sort((a, b) => a.createdAt - b.createdAt)) {
      if (self.navigator.onLine === false) break
      const draft = await claimDraft(id)
      if (!draft) continue

      let result
      try {
        result = await sendDraft(draft)
      } catch {
        result = { retry: true }
      }
      if (result.synced) {
        if (await saveClaim(draft, 'synced'))
          await notify(draft.groupId, 'synced')
      } else {
        if (result.error) {
          draft.error = result.error
        } else {
          const attempts = (draft.retryCount ?? 0) + 1
          draft.retryCount = attempts
          draft.retryAt =
            Date.now() + Math.min(20 * 2 ** (attempts - 1), 300) * 1000
        }
        const status = result.error ? 'rejected' : 'retry'
        if (await saveClaim(draft, status)) await notify(draft.groupId, status)
      }
    }
  }

  return {
    readAll,
    readGroup,
    saveGroup,
    downloadGroup,
    clearHistory,
    forgetGroup,
    saveDraft,
    discardDraft,
    sync,
  }
})()
