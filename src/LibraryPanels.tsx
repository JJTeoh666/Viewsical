import { version } from '../package.json';
import { useEffect, useState } from 'react';
import { AlertCircle, ArrowDownToLine, Check, CheckCircle2, Clock3, Folder, History, LoaderCircle, Pause, Play, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { api } from './api';
import { bytes, errorMessage, progressPercent, relativeDate, time } from './format';
import { EmptyState, IconButton, Logo, Modal, Thumbnail } from './ui';
import { MediaCachePanel } from './MediaCachePanel';
import type { AppSettings, DownloadTask, HistoryItem, MediaItem, SessionSnapshot, ToolStatus } from './types';

const active = new Set(['queued', 'resolving', 'downloading', 'merging', 'validating']);

export function DownloadsPanel({ tasks, onPlay, onDownload, onDeleted, onSearch, onError }: { tasks: DownloadTask[]; onPlay: (task: DownloadTask) => void; onDownload: (item: MediaItem) => void; onDeleted: (id: string) => void; onSearch: () => void; onError: (error: unknown) => void }) {
  const [missing, setMissing] = useState<Set<string> | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DownloadTask | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const hasCompleted = tasks.some(task => task.status === 'completed');

  useEffect(() => {
    if (!hasCompleted) return;
    let disposed = false;
    let scanning = false;
    let reportedError = false;
    async function scan() {
      if (scanning) return;
      scanning = true;
      try {
        const ids = await api.missingDownloads();
        if (!disposed) setMissing(new Set(ids));
        reportedError = false;
      } catch (error) {
        if (disposed) return;
        setMissing(current => current ?? new Set());
        if (!reportedError) onError(error);
        reportedError = true;
      } finally {
        scanning = false;
      }
    }
    void scan();
    const interval = window.setInterval(scan, 5_000);
    window.addEventListener('focus', scan);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', scan);
    };
  }, [hasCompleted, onError]);

  async function reveal(task: DownloadTask) {
    try {
      await api.revealDownload(task.id);
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 'not_found') {
        setMissing(current => new Set(current).add(task.id));
      }
      onError(error);
    }
  }

  async function deleteDownload() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.downloadAction(deleteTarget.id, 'delete');
      onDeleted(deleteTarget.id);
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  if (hasCompleted && missing === null) return <p className="muted" role="status">Checking downloaded files…</p>;
  const visibleTasks = tasks.filter(task => task.status !== 'cancelled' && !missing?.has(task.id));
  if (!visibleTasks.length && !deleteTarget) return <EmptyState icon={ArrowDownToLine} title="Take your videos with you" action={<button className="button secondary" onClick={onSearch}><Search size={18} />Find a video</button>}>Download a video or its audio to watch and listen offline. Your downloads will appear here.</EmptyState>;
  return <><div className="downloads-list">{visibleTasks.map(task => <article className="download-card" key={task.id}>
    <button className="download-thumbnail" onClick={() => task.status === 'completed' ? onPlay(task) : onDownload(task.video)} aria-label={`${task.status === 'completed' ? 'Play downloaded' : 'Download options for'} ${task.video.title}`}><Thumbnail item={task.video} /></button>
    <div className="download-copy"><div className="download-title-row"><h2>{task.video.title}</h2><span className={`download-status status-${task.status}`}>{task.status === 'completed' ? <CheckCircle2 size={14} /> : task.status === 'failed' ? <AlertCircle size={14} /> : task.status === 'paused' ? <Pause size={13} /> : active.has(task.status) ? <LoaderCircle size={14} className="spin" /> : null}{task.status === 'completed' ? 'Ready offline' : task.status[0].toUpperCase() + task.status.slice(1)}</span></div>
      <p className="video-channel">{task.video.channel}<span className="metadata-separator">·</span>{task.mode === 'audio' ? 'Audio' : `${task.quality}p limit`}<span className="metadata-separator">·</span>{task.format === 'original' ? 'Original audio' : task.format.toUpperCase()}</p>
      {!['completed', 'cancelled'].includes(task.status) && <div className={`download-progress ${task.status === 'failed' ? 'progress-failed' : ''}`} role="progressbar" aria-label={`Downloading ${task.video.title}`} aria-valuenow={progressPercent(task.progress)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progressPercent(task.progress)}%` }} /></div>}
      <div className="download-stats"><span>{task.status === 'completed' ? bytes(task.totalBytes ?? task.downloadedBytes) : `${bytes(task.downloadedBytes)}${task.totalBytes ? ` / ${bytes(task.totalBytes)}` : ''}`}</span>{task.speed && active.has(task.status) && <span>{task.speed}</span>}{task.eta && active.has(task.status) && <span>{task.eta} remaining</span>}{task.status === 'downloading' && <span>{Math.floor(progressPercent(task.progress))}%</span>}</div>{task.error && <p className="task-error">{task.error}</p>}
    </div><div className="download-actions">{task.status === 'completed' ? <>
      <IconButton label={`Play ${task.video.title} offline`} onClick={() => onPlay(task)}><Play size={20} /></IconButton>
      <IconButton label="Show file in folder" onClick={() => void reveal(task)}><Folder size={20} /></IconButton>
      <IconButton label={`Delete ${task.video.title} download`} onClick={() => { setDeleteError(''); setDeleteTarget(task); }}><Trash2 size={20} /></IconButton>
    </> : <>{active.has(task.status) ? <IconButton label="Pause download" onClick={() => void api.downloadAction(task.id, 'pause').catch(onError)}><Pause size={20} /></IconButton> : task.status === 'paused' || task.status === 'failed' ? <IconButton label={task.status === 'failed' ? 'Retry download' : 'Resume download'} onClick={() => void api.downloadAction(task.id, 'resume').catch(onError)}><Play size={20} /></IconButton> : null}{task.status !== 'cancelled' && <IconButton label="Cancel download" onClick={() => void api.downloadAction(task.id, 'cancel').catch(onError)}><X size={20} /></IconButton>}</>}</div>
  </article>)}</div>
    {deleteTarget && <Modal title="Delete download?" onClose={() => { if (!deleting) setDeleteTarget(null); }}>
      <p className="modal-intro">Permanently delete the downloaded file for <strong>{deleteTarget.video.title}</strong>?</p>
      {deleteError && <div className="inline-error" role="alert"><AlertCircle size={18} /><span>{deleteError}</span></div>}
      <div className="modal-footer">
        <button type="button" className="button secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</button>
        <button type="button" className="button primary" disabled={deleting} onClick={() => void deleteDownload()}>{deleting ? 'Deleting…' : 'Delete download'}</button>
      </div>
    </Modal>}
  </>;
}

export function HistoryPanel({ entries, onPlay, onDownload }: { entries: HistoryItem[]; onPlay: (item: MediaItem) => void; onDownload: (item: MediaItem) => void }) {
  if (!entries.length) return <EmptyState icon={History} title="Pick up where you left off">Videos you watch will appear here with your saved position. This history is local to Viewsical.</EmptyState>;
  return <div className="history-list">{entries.map(entry => <article className="history-row" key={entry.video.id}><button className="history-thumbnail" onClick={() => onPlay(entry.video)} aria-label={`Play ${entry.video.title}`}><Thumbnail item={entry.video} /></button><div><button className="video-title text-button" onClick={() => onPlay(entry.video)}>{entry.video.title}</button><p className="video-channel">{entry.video.channel}</p><p className="history-position"><Clock3 size={14} />{relativeDate(entry.updatedAt)}{entry.duration > 0 && <><span className="metadata-separator">·</span>{time(entry.duration)}</>}</p></div><IconButton label={`Download ${entry.video.title}`} onClick={() => onDownload(entry.video)}><ArrowDownToLine size={20} /></IconButton></article>)}</div>;
}

export function SettingsPanel({ settings, session, checkingAccount, tools, onSave, onSignIn, onSignOut, onClearHistory, onError }: { settings: AppSettings; session: SessionSnapshot; checkingAccount: boolean; tools: ToolStatus[]; onSave: (value: AppSettings) => void; onSignIn: () => void; onSignOut: () => Promise<boolean>; onClearHistory: () => void; onError: (error: unknown) => void }) {
  const connected = session.status === 'connected';
  return <div className="settings-page">
    <section className="settings-section"><h2>Appearance</h2><div className="setting-row"><div><strong>Theme</strong><p>Choose how Viewsical looks.</p></div><select aria-label="Theme" value={settings.theme} onChange={event => onSave({ ...settings, theme: event.target.value })}><option value="system">Use system setting</option><option value="light">Light</option><option value="dark">Dark</option></select></div></section>
    <section className="settings-section">
      <h2>Window</h2>
      <div className="setting-row">
        <div><strong id="close-to-tray-label">Minimize to tray on close</strong><p id="close-to-tray-description">Keep playback and downloads running in the Windows tray when you click X.</p></div>
        <button type="button" className="setting-switch" role="switch" aria-labelledby="close-to-tray-label" aria-describedby="close-to-tray-description" aria-checked={settings.closeToTray === true} onClick={() => onSave({ ...settings, closeToTray: !settings.closeToTray })}><span /></button>
      </div>
    </section>
    <section className="settings-section"><h2>Playback</h2><div className="setting-row"><div><strong>Normalize audio</strong><p>Reduce loud videos using YouTube’s loudness information. Keeps your volume setting and original files unchanged. Videos without this information keep their original level.</p></div><button className="setting-switch" role="switch" aria-label="Normalize audio" aria-checked={settings.normalizeAudio} onClick={() => onSave({ ...settings, normalizeAudio: !settings.normalizeAudio })}><span /></button></div><div className="setting-row"><div><strong id="remember-playback-mode-label">Remember playback mode</strong><p id="remember-playback-mode-description">Keep using the last video or audio-only mode you chose, even after reopening Viewsical.</p></div><button type="button" className="setting-switch" role="switch" aria-labelledby="remember-playback-mode-label" aria-describedby="remember-playback-mode-description" aria-checked={settings.rememberPlaybackMode} onClick={() => onSave({ ...settings, rememberPlaybackMode: !settings.rememberPlaybackMode, alwaysAudioOnly: false })}><span /></button></div><div className="setting-row"><div><strong>Always start with audio only</strong><p>Start every video and queue item in audio-only mode. You can switch the current item to video in playback settings.</p></div><button className="setting-switch" role="switch" aria-label="Always start with audio only" aria-checked={settings.alwaysAudioOnly} onClick={() => onSave({ ...settings, alwaysAudioOnly: !settings.alwaysAudioOnly, rememberPlaybackMode: false })}><span /></button></div><div className="setting-row"><div><strong>Default video quality</strong><p>Use the best available source within this limit.</p></div><select aria-label="Default video quality" value={settings.defaultQuality} onChange={event => onSave({ ...settings, defaultQuality: Number(event.target.value) })}>{[360, 480, 720, 1080, 1440, 2160, 4320].map(value => <option value={value} key={value}>Up to {value}p</option>)}</select></div><div className="setting-row"><div><strong>Playback speed</strong><p>The starting speed for new videos.</p></div><select aria-label="Default playback speed" value={settings.playbackRate} onChange={event => onSave({ ...settings, playbackRate: Number(event.target.value) })}>{[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <option value={value} key={value}>{value === 1 ? 'Normal' : `${value}×`}</option>)}</select></div></section>
    <MediaCachePanel generation={session.generation} />
    <section className="settings-section"><h2>Downloads</h2><div className="setting-row folder-setting"><div><strong>Download folder</strong><p className="folder-path">{settings.downloadDirectory || 'Viewsical’s app data folder'}</p></div><button className="button secondary small" onClick={() => void api.selectDirectory().then(path => { if (path) onSave({ ...settings, downloadDirectory: path }); }).catch(onError)}><Folder size={17} />Change</button></div><p className="settings-note">This folder is used for new downloads. Paused downloads keep their partial files, and completed downloads are available offline.</p></section>
    <section className="settings-section"><h2>Account & privacy</h2><div className="setting-row"><div><strong>{connected ? session.label || 'YouTube account connected' : 'YouTube account'}</strong><p>{checkingAccount ? 'Checking YouTube sign-in…' : connected ? 'Subscriptions and playlists are available for browsing.' : 'Sign in in the app’s dedicated YouTube window.'}</p></div>{!checkingAccount && <button className="button secondary small" onClick={onSignIn}>{connected ? 'Manage sign-in' : 'Sign in'}</button>}</div>{connected && !checkingAccount && <div className="setting-row"><div><strong>Switch account</strong><p>Clear this app’s session, then sign in with another account.</p></div><button className="button secondary small" onClick={() => void onSignOut().then(success => { if (success) onSignIn(); })}>Switch account</button></div>}<div className="privacy-note"><ShieldCheck size={20} /><p>Watch history and playback positions stay on this device. Viewsical does not intentionally report playback to your YouTube watch history.</p></div><div className="setting-row"><div><strong>Local watch history</strong><p>Clear saved videos and playback positions.</p></div><button className="button secondary small" onClick={onClearHistory}>Clear history</button></div></section>
    <section className="settings-section"><h2>Media tools</h2><p className="settings-note">Viewsical uses local tools to resolve, play, and save media.</p>{tools.length ? tools.map(tool => <div className="tool-row" key={tool.name}><span className={`tool-indicator ${tool.available ? 'available' : ''}`}>{tool.available ? <Check size={15} /> : <AlertCircle size={15} />}</span><strong>{tool.name}</strong><span>{tool.available ? tool.version || 'Installed' : 'Missing — run the media tools setup'}</span></div>) : <p className="muted">Tool status is available in the desktop app.</p>}</section>
    <section className="settings-about"><Logo small /><p>Version {version}</p><span>An independent desktop video player.</span></section>
  </div>;
}
