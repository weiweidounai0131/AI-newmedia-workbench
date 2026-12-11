import { useEffect, useMemo, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@heroui/react';
import { api, type UpdateStatus } from '../api/client';
import { Icon } from '../icons';
import { useToastMsg } from '../lib/ui';

const NEVER_REMIND_KEY = 'nmw_update_never_remind_v1';

export function isUpdateReminderMuted(): boolean {
  try {
    return localStorage.getItem(NEVER_REMIND_KEY) === '1';
  } catch {
    return false;
  }
}

export function setUpdateReminderMuted(muted: boolean): void {
  try {
    if (muted) {
      localStorage.setItem(NEVER_REMIND_KEY, '1');
    } else {
      localStorage.removeItem(NEVER_REMIND_KEY);
    }
    window.dispatchEvent(new CustomEvent('nmw:update-remind-changed', { detail: { muted } }));
  } catch {
    /* ignore */
  }
}

export interface OpenUpdateModalDetail {
  currentVersion?: string;
  version?: string;
  notes?: string;
}

export function triggerOpenUpdateModal(detail?: OpenUpdateModalDetail): void {
  window.dispatchEvent(new CustomEvent('nmw:open-update-modal', { detail }));
}

interface ParsedNoteBlock {
  kind: 'heading' | 'bullet' | 'text';
  text: string;
}

function parseReleaseNotes(raw?: string): ParsedNoteBlock[] {
  if (!raw || !raw.trim()) return [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedNoteBlock[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: 'heading', text: headingMatch[1].replace(/\*\*/g, '').trim() });
      continue;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.+)$/) || line.match(/^\d+[.)、]\s*(.+)$/);
    if (bulletMatch) {
      blocks.push({ kind: 'bullet', text: bulletMatch[1].replace(/\*\*/g, '').trim() });
      continue;
    }
    blocks.push({ kind: 'text', text: line.replace(/\*\*/g, '').trim() });
  }
  return blocks;
}

export function UpdateModal({
  isOpen,
  onClose,
  currentVersion,
  initialVersion,
  initialNotes,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentVersion: string;
  initialVersion?: string;
  initialNotes?: string;
}) {
  const toast = useToastMsg();
  const [status, setStatus] = useState<UpdateStatus>({ phase: 'idle', percent: 0 });
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    let active = true;
    void api
      .getUpdateStatus()
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {});
    const unlisten = api.onUpdateStatus((s) => {
      if (!active) return;
      setStatus(s);
      if (s.phase === 'error' || s.phase === 'idle') {
        setInstalling(false);
      }
    });
    return () => {
      active = false;
      unlisten();
    };
  }, []);

  const targetVersion = status.version || initialVersion || '';
  const notesText = status.notes ?? initialNotes ?? '';
  const noteBlocks = useMemo(() => parseReleaseNotes(notesText), [notesText]);

  const busy = installing || status.phase === 'downloading' || status.phase === 'installing';
  const isError = status.phase === 'error';

  function handleNeverRemind() {
    if (busy) return;
    setUpdateReminderMuted(true);
    onClose();
    toast('已关闭更新弹窗提醒，之后打开软件将不再自动弹窗；你仍可随时在「设置 → 软件更新」手动检查', 'default');
  }

  function handleLater() {
    if (busy) return;
    onClose();
  }

  async function handleUpdateNow() {
    if (busy) return;
    setInstalling(true);
    try {
      await api.installUpdate();
    } catch (e: any) {
      setInstalling(false);
      toast(e?.message || '下载或安装更新失败，请稍后重试', 'danger');
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      size="lg"
      scrollBehavior="inside"
      isDismissable={!busy}
      hideCloseButton={busy}
    >
      <ModalContent>
        {() => (
          <>
            <ModalHeader className="update-modal-head">
              <div className="update-modal-head-row">
                <span className="update-modal-icon" aria-hidden="true">
                  <Icon name="spark" className="ic" size={18} />
                </span>
                <div className="update-modal-title-wrap">
                  <div className="update-modal-title">发现新版本 {targetVersion ? `v${targetVersion}` : ''}</div>
                  <div className="update-modal-ver-line">
                    <span className="update-ver-pill old">{currentVersion ? `当前 v${currentVersion}` : '当前版本未知'}</span>
                    <Icon name="arrow" className="ic" size={13} />
                    <span className="update-ver-pill new">{targetVersion ? `最新 v${targetVersion}` : '新版本'}</span>
                  </div>
                </div>
              </div>
            </ModalHeader>

            <ModalBody className="update-modal-body">
              <div className="update-notes-card">
                <div className="update-notes-label">本次更新内容</div>
                {noteBlocks.length > 0 ? (
                  <div className="update-notes-content">
                    {noteBlocks.map((b, idx) => {
                      if (b.kind === 'heading') {
                        return <div key={idx} className="update-note-heading">{b.text}</div>;
                      }
                      if (b.kind === 'bullet') {
                        return (
                          <div key={idx} className="update-note-bullet">
                            <span className="update-note-dot" aria-hidden="true" />
                            <span>{b.text}</span>
                          </div>
                        );
                      }
                      return <p key={idx} className="update-note-text">{b.text}</p>;
                    })}
                  </div>
                ) : (
                  <p className="update-note-empty">
                    本次更新包含功能优化与体验改进。安装包将通过 Ed25519 签名校验，下载完成后自动安装并重启工作台。
                  </p>
                )}
              </div>

              {status.phase === 'downloading' && (
                <div className="update-modal-progress" role="status" aria-live="polite">
                  <div className="update-download-copy">
                    <span>{status.message || '正在下载更新包…'}</span>
                    <strong>{status.percent}%</strong>
                  </div>
                  <div className="update-download-track">
                    <div style={{ width: `${status.percent}%` }} />
                  </div>
                </div>
              )}

              {status.phase === 'installing' && (
                <div className="update-modal-progress" role="status" aria-live="polite">
                  <div className="update-download-copy">
                    <span>{status.message || '签名校验通过，正在安装并重启工作台…'}</span>
                    <strong>100%</strong>
                  </div>
                  <div className="update-download-track">
                    <div style={{ width: '100%' }} />
                  </div>
                </div>
              )}

              {isError && (
                <div className="update-modal-error" role="alert">
                  <Icon name="alert" className="ic" size={15} />
                  <span>{status.message || '下载或安装更新失败，请检查网络后重试。'}</span>
                </div>
              )}
            </ModalBody>

            <ModalFooter className="update-modal-footer">
              <Button
                variant="light"
                className="update-btn-mute"
                isDisabled={busy}
                onPress={handleNeverRemind}
              >
                不再提醒
              </Button>
              <div className="update-modal-actions">
                <Button
                  variant="bordered"
                  className="topic-outline-button"
                  isDisabled={busy}
                  onPress={handleLater}
                >
                  稍后
                </Button>
                <Button
                  color="primary"
                  isLoading={busy}
                  onPress={() => void handleUpdateNow()}
                >
                  {status.phase === 'downloading'
                    ? `下载中 ${status.percent}%`
                    : status.phase === 'installing'
                      ? '正在安装…'
                      : isError
                        ? '重试更新'
                        : '更新'}
                </Button>
              </div>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
