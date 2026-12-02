import { useMemo, useState } from 'react';
import { Button, Textarea, Input, Chip, Slider } from '@heroui/react';
import { useApp, setChutu, setTishici, setView, updateWorkflow, type LibFile } from '../store/appStore';
import { api } from '../api/client';
import { Icon } from '../icons';
import { AiStreamBox } from '../motion';
import { useToastMsg, copyText } from '../lib/ui';
import { readLocalDocumentText } from '../lib/mediaExtract';
import {
  LibraryImportModal,
  RecordImportModal,
  type ImportRecordItem,
} from '../components/ImportModals';

export default function Tishici() {
  const t = useApp((s) => s.tishici);
  const xigaoOut = useApp((s) => s.xigao.out);
  const xigaoTitle = useApp((s) => s.xigao.importTitle);
  const xigaoTable = useApp((s) => s.xigaoTable);
  const creativeOut = useApp((s) => s.creative.out);
  const creativeTitle = useApp((s) => s.creative.title);
  const creativeTable = useApp((s) => s.creativeTable);
  const lib = useApp((s) => s.lib);
  const toast = useToastMsg();

  const [optimizeHint, setOptimizeHint] = useState('');
  const [xigaoImportOpen, setXigaoImportOpen] = useState(false);
  const [creativeImportOpen, setCreativeImportOpen] = useState(false);
  const [libImportOpen, setLibImportOpen] = useState(false);

  async function onLocalUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = await readLocalDocumentText(f);
      if (!text.trim()) throw new Error('未读取到正文内容');
      setTishici({ src: text.trim() });
      toast(`已从本地导入「${f.name}」`, 'success');
    } catch (error: any) {
      toast(error?.message || '文件导入失败', 'danger');
    } finally {
      e.target.value = '';
    }
  }

  async function importFromLibraryFile(file: LibFile) {
    try {
      const res = await api.readLibraryWord(file.folder, file.name);
      if (res.error || !res.text?.trim()) throw new Error(res.error || '读取文件失败');
      setTishici({ src: res.text.trim() });
      toast(`已从素材库导入「${file.name}」`, 'success');
    } catch (err: any) {
      toast(err?.message || '从素材库导入失败', 'danger');
    }
  }

  async function generate(optimize = false) {
    if (t.generating) return toast('提示词仍在生成中，请等待完成后再操作', 'warning');
    if (!t.src.trim()) return toast('请先填写输入内容', 'warning');
    if (optimize && !optimizeHint.trim()) return toast('请先填写优化意见', 'warning');
    setTishici({ generating: true });
    try {
      const r = await api.genTishici({
        source: t.src,
        desc: [t.desc.trim(), t.constraints.trim() ? `约束：${t.constraints.trim()}` : ''].filter(Boolean).join('\n'),
        type: t.type,
        imageCount: t.imageCount,
        optimizeHint: optimize ? optimizeHint.trim() : undefined,
        previousText: optimize ? t.outText : undefined,
        previousImg: optimize ? t.outImg : undefined,
        previousImgs: optimize ? t.outImgs : undefined,
      });
      if (r.error) throw new Error(r.error);
      const text = t.type === 'tp' ? r.outText ?? r.text ?? '' : '';
      const responseImgs = Array.isArray(r.outImgs) ? r.outImgs : Array.isArray(r.imgs) ? r.imgs : r.outImg ? [r.outImg] : r.img ? [r.img] : [];
      const imgs = responseImgs.map((item) => String(item || ''));
      const img = imgs[0] || '';
      const requiredCount = t.imageCount;
      const complete = t.type === 'img'
        ? Boolean(img.trim())
        : Boolean(text.trim()) && imgs.length >= requiredCount && imgs.slice(0, requiredCount).every((item) => item.trim());
      setTishici({
        outText: text,
        outImg: img,
        outImgs: imgs,
        done: complete,
        parseMode: r.parseMode || r.mode || '',
      });
      const mode = r.parseMode || r.mode;
      if (optimize) toast('已按意见优化', 'success');
      else toast(mode === 'failed' ? 'AI 未按格式输出，已整段放入文案框' : mode === 'partial' ? '部分图片提示词缺失，请补齐后再出图' : mode === 'fallback' ? '已按小标题兜底拆分' : '提示词已生成', mode === 'delim' || mode === 'single' ? 'success' : 'warning');
    } catch (e: any) {
      toast(e?.message || '生成失败', 'danger');
    } finally {
      setTishici({ generating: false });
    }
  }

  const parseNote =
    t.parseMode === 'fallback'
      ? { cls: 'warn', msg: 'AI 未使用约定分隔符，系统已按「图片提示词」小标题兜底拆分，请核对两框内容是否正确。' }
      : t.parseMode === 'partial'
        ? { cls: 'warn', msg: `AI 少生成了部分图片提示词，请补齐 ${t.imageCount} 张图片的提示词后再出图。` }
        : t.parseMode === 'failed'
          ? { cls: 'err', msg: '拆分失败：AI 输出里既没有分隔符也没有小标题，已整段放入「文字文案」。可重新生成，或手动把图片提示词剪切到下框。' }
          : null;

  const outputImgs = t.outImgs?.length ? t.outImgs : t.outImg.trim() ? [t.outImg] : [];
  const visibleImageCount = t.imageCount;
  const hasAllImagePrompts = outputImgs.length >= visibleImageCount && outputImgs.slice(0, visibleImageCount).every((item) => item.trim());

  function setImagePrompt(index: number, value: string) {
    const next = Array.from({ length: visibleImageCount }, (_, current) => (current === index ? value : outputImgs[current] || ''));
    setTishici({
      outImg: next[0] || '',
      outImgs: next,
      done: t.type === 'img'
        ? Boolean(next[0]?.trim())
        : Boolean(t.outText.trim()) && next.every((item) => item.trim()),
    });
  }

  const xigaoRecords = useMemo<ImportRecordItem[]>(() => {
    const items: ImportRecordItem[] = [];
    if (xigaoOut.trim()) {
      items.push({
        id: '__current_xigao__',
        title: xigaoTitle || '当前「改写」最新输出',
        content: xigaoOut.trim(),
        subtitle: '当前改写工作台实时内容',
        badge: '最新',
      });
    }
    for (const record of xigaoTable) {
      if (!record.content.trim()) continue;
      items.push({
        id: record.id,
        title: record.title,
        content: record.content.trim(),
        subtitle: `${record.date} · ${record.source === '—' ? '手动导入' : record.source}`,
      });
    }
    return items;
  }, [xigaoOut, xigaoTitle, xigaoTable]);

  const creativeRecords = useMemo<ImportRecordItem[]>(() => {
    const items: ImportRecordItem[] = [];
    if (creativeOut.trim()) {
      items.push({
        id: '__current_creative__',
        title: creativeTitle || '当前「借势」最新输出',
        content: creativeOut.trim(),
        subtitle: '当前借势工作台实时内容',
        badge: '最新',
      });
    }
    for (const record of creativeTable) {
      if (!record.content.trim()) continue;
      items.push({
        id: record.id,
        title: record.title,
        content: record.content.trim(),
        subtitle: `${record.date} · 参考：${record.hotTitle || '—'}`,
      });
    }
    return items;
  }, [creativeOut, creativeTitle, creativeTable]);

  function confirmAndGoToChutu() {
    const requiredCount = t.imageCount;
    const prompts = t.outImgs?.length ? t.outImgs : t.outImg.trim() ? [t.outImg] : [];
    if (prompts.length < requiredCount || prompts.slice(0, requiredCount).some((item) => !item.trim())) {
      return toast(`请先补齐 ${requiredCount} 张图片的提示词`, 'warning');
    }
    setChutu({
      prompt: prompts[0],
      refImg: '',
      refImgName: '',
      b64: null,
      done: false,
    });
    updateWorkflow('tishici', true);
    setView('chutu');
    toast(requiredCount > 1 ? '已带入第 1 张图片提示词；其余提示词保留在当前页面' : '提示词已确认，已带入出图', 'success');
  }

  return (
    <div className="two-col">
      <div>
        <div className="panel">
          <div className="panel-head">
            <h3>
              <Icon name="layers" className="ic" size={18} /> 内容导入
            </h3>
            <div className="spacer" />
            <Button size="sm" variant="bordered" className="topic-outline-button" onPress={() => setCreativeImportOpen(true)}>
              <Icon name="spark" className="ic" size={13} /> 借势表
            </Button>
            <Button size="sm" variant="bordered" className="topic-outline-button" onPress={() => setXigaoImportOpen(true)}>
              <Icon name="pen" className="ic" size={13} /> 改写表
            </Button>
            <Button size="sm" variant="bordered" className="topic-outline-button" onPress={() => setLibImportOpen(true)}>
              <Icon name="archive" className="ic" size={13} /> 素材库
            </Button>
            <Button as="label" size="sm" variant="bordered" className="topic-outline-button" style={{ cursor: 'pointer' }}>
              <Icon name="upload" className="ic" size={13} /> 本地导入
              <input
                type="file"
                accept=".docx,.xlsx,.txt,.md,text/plain"
                style={{ display: 'none' }}
                onChange={onLocalUpload}
              />
            </Button>
          </div>
          <div className="panel-body">
            <div className="subtabs" style={{ marginBottom: 14 }}>
              <button disabled={t.generating} className={`subtabs-btn ${t.type === 'img' ? 'active' : ''}`} onClick={() => setTishici({ type: 'img', outText: '', outImg: '', outImgs: [], done: false, parseMode: '' })}>
                图片
              </button>
              <button disabled={t.generating} className={`subtabs-btn ${t.type === 'tp' ? 'active' : ''}`} onClick={() => setTishici({ type: 'tp', outText: '', outImg: '', outImgs: [], done: false, parseMode: '' })}>
                文字 + 图片
              </button>
            </div>
            <div className="field">
              <label>输入内容（贴入）</label>
              <Textarea
                value={t.src}
                onValueChange={(v) => setTishici({ src: v })}
                isDisabled={t.generating}
                minRows={6}
                placeholder="贴入改写或借势后的内容…"
              />
            </div>
            <div className="field">
              <label>图需求描述</label>
              <Input
                value={t.desc}
                onValueChange={(v) => setTishici({ desc: v })}
                isDisabled={t.generating}
                placeholder="例：端午粽子 + WiFi 融合，3:4 竖版"
              />
            </div>
            <div className="field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <label style={{ marginBottom: 0 }}>图片数量</label>
                <Chip size="sm" color="primary" variant="flat">{t.imageCount} 张</Chip>
              </div>
              <Slider
                aria-label="图片数量"
                minValue={1}
                maxValue={9}
                step={1}
                value={t.imageCount}
                isDisabled={t.generating}
                showTooltip
                showSteps
                onChange={(value) => {
                  const count = Number(Array.isArray(value) ? value[0] : value);
                  if (!Number.isNaN(count)) setTishici({ imageCount: count, outImg: '', outImgs: [], done: false, parseMode: '' });
                }}
              />
              <div className="tiny" style={{ marginTop: 4 }}>拖动选择 1–9 张配图</div>
            </div>
            <div className="field">
              <label>约束</label>
              <Input value={t.constraints} isDisabled={t.generating} onValueChange={(v) => setTishici({ constraints: v })} placeholder="例：思源黑体 · 宽 1080 · 负面：政企风 / 乱码" />
            </div>
            <Button color="primary" className="w-full" style={{ marginTop: 14 }} isLoading={t.generating} isDisabled={t.generating} onPress={() => generate(false)}>
              AI 生成提示词
            </Button>
          </div>
        </div>
      </div>

      <div>
        <div className="panel">
          <div className="panel-head">
            <h3>
              <Icon name="wand" className="ic" size={18} /> 生成提示词
            </h3>
            <div className="spacer" />
          </div>
          <div className="panel-body">
            {parseNote && (
              <div className={`parse-note ${parseNote.cls}`}>
                <Icon name="alert" className="ic" size={15} />
                <span>{parseNote.msg}</span>
                <Button size="sm" variant="light" isDisabled={t.generating} onPress={() => generate(false)}>
                  <Icon name="refresh" className="ic" size={14} /> 重新生成
                </Button>
              </div>
            )}
            {t.generating ? (
              <AiStreamBox
                streaming
                content=""
                placeholder=""
                streamingLabel={t.type === 'tp' ? 'AI 正在生成并拆解图文文案与图片提示词…' : 'AI 正在构思画面构图与视觉提示词…'}
                subLabel="提示词引擎"
                lines={6}
                minHeight={240}
              />
            ) : (
              <>
                {t.type === 'tp' && (
                  <div id="tTextWrap">
                    <div className="out-head">
                      <b style={{ fontSize: 13 }}>文字文案</b>
                      {t.parseMode === 'delim' && <Chip size="sm" variant="flat" color="success">已拆分</Chip>}
                      <div className="spacer" />
                      <Button size="sm" variant="light" isDisabled={!t.outText} onPress={() => copyText(t.outText)}>
                        <Icon name="copy" className="ic" size={14} /> 复制
                      </Button>
                    </div>
                    <Textarea
                      aria-label="文字文案"
                      className="output-editor"
                      value={t.outText}
                      onValueChange={(v) => setTishici({ outText: v, done: t.type === 'img' ? Boolean(outputImgs[0]?.trim()) : Boolean(v.trim()) && hasAllImagePrompts })}
                      minRows={6}
                      placeholder="点击左侧「AI 生成提示词」生成提示词"
                    />
                  </div>
                )}
                {Array.from({ length: visibleImageCount }, (_, index) => (
                  <div key={index} id={index === 0 ? 'tImgWrap' : undefined} style={t.type === 'tp' || index > 0 ? { marginTop: 14 } : undefined}>
                    <div className="out-head">
                      <b style={{ fontSize: 13 }}>{`图片 ${index + 1} 提示词`}</b>
                      <div className="spacer" />
                      <Button size="sm" variant="light" isDisabled={!outputImgs[index]} onPress={() => copyText(outputImgs[index] || '')}>
                        <Icon name="copy" className="ic" size={14} /> 复制
                      </Button>
                    </div>
                    <Textarea
                      aria-label={`图片 ${index + 1} 提示词`}
                      className="output-editor output-editor-code"
                      value={outputImgs[index] || ''}
                      onValueChange={(v) => setImagePrompt(index, v)}
                      minRows={6}
                      placeholder="点击左侧「AI 生成提示词」生成提示词"
                    />
                  </div>
                ))}
              </>
            )}
            <div className="optimize">
              <div>
                <div className="lab">不满意？输入修改意见</div>
                <Input
                  aria-label="提示词优化意见"
                  value={optimizeHint}
                  onValueChange={setOptimizeHint}
                  placeholder="例：标题再俏皮点"
                  size="sm"
                />
              </div>
              <Button size="sm" isDisabled={!t.done || t.generating} variant="bordered" className="topic-outline-button" onPress={() => generate(true)}>
                <Icon name="refresh" className="ic" size={14} /> AI 优化
              </Button>
            </div>
            <div className="confirm-handoff">
              <span>确认人工编辑后的图片提示词，再进入出图。</span>
              <Button color="primary" isDisabled={!hasAllImagePrompts} onPress={confirmAndGoToChutu}>
                <Icon name="image" className="ic" size={14} /> 确认并出图
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 全站统一样式的导入弹窗 */}
      <RecordImportModal
        isOpen={creativeImportOpen}
        onClose={() => setCreativeImportOpen(false)}
        title="借势表"
        description="选择一条借势内容导入到提示词工作台"
        emptyText="借势表暂无可导入内容，请先完成一次借势生成"
        items={creativeRecords}
        onSelect={(item) => {
          setTishici({ src: item.content });
          toast(`已导入「${item.title}」`, 'success');
        }}
      />

      <RecordImportModal
        isOpen={xigaoImportOpen}
        onClose={() => setXigaoImportOpen(false)}
        title="改写表"
        description="选择一条改写内容导入到提示词工作台"
        emptyText="改写表暂无可导入内容，请先完成一次改写生成"
        items={xigaoRecords}
        onSelect={(item) => {
          setTishici({ src: item.content });
          toast(`已导入「${item.title}」`, 'success');
        }}
      />

      <LibraryImportModal
        isOpen={libImportOpen}
        onClose={() => setLibImportOpen(false)}
        files={lib}
        allowedKinds={['w', 'x']}
        excludeFolders={['图片', '排版', '选题']}
        defaultFolder="洗稿"
        title="素材库"
        description="按文件夹目录浏览并选择素材库中的文稿或分镜表"
        onSelect={(file) => void importFromLibraryFile(file)}
      />
    </div>
  );
}
