import { useState, useEffect, useCallback } from 'react';
import { BarChart3, Database, Play, Loader2, Plus, CheckCircle2, XCircle, Terminal, Link2, ChevronDown } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { ApiService } from './lib/api';
import type { AgentResult, Task, Connector, ScheduledJob } from './lib/api';
import { getTaskIdFromUrl, setTaskIdInUrl, getTaskShareUrl, formatShortTaskId } from './lib/taskUrl';
import {
  parseChartConfig,
  getChartDisplayMeta,
  getReportMetrics,
  getNarrativeDisplay,
  parseAgentReasoning,
  parseAnalysisPlan,
  parseFindings,
  parseQueryTrace,
  sanitizeReasoning,
  formatMetric,
  DATA_PREVIEW_ROW_LIMIT,
  type QueryTraceStep,
} from './lib/report';

function App() {
  const [activeTab, setActiveTab] = useState<'main' | 'settings'>('main');
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [selectedConnectorId, setSelectedConnectorId] = useState<number | ''>('');
  
  const [businessGoal, setBusinessGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [agentLogs, setAgentLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [loadingTaskDetail, setLoadingTaskDetail] = useState(false);
  const [configExpanded, setConfigExpanded] = useState(true);
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  
  // Settings Form
  const [newConnName, setNewConnName] = useState('');
  const [newConnUrl, setNewConnUrl] = useState('');
  
  const [editingConnId, setEditingConnId] = useState<number | null>(null);
  const [editConnName, setEditConnName] = useState('');
  const [editConnUrl, setEditConnUrl] = useState('');
  
  const [testingConn, setTestingConn] = useState(false);
  const [toast, setToast] = useState<{message: string, type: 'success' | 'error'} | null>(null);

  const showToast = (message: string, type: 'success' | 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const getAgentLogMeta = (log: string) => {
    if (log.startsWith('[分析计划]')) return { label: '计划', className: 'bg-fuchsia-500/20 text-fuchsia-200' };
    if (log.startsWith('[结论]')) return { label: '结论', className: 'bg-rose-500/20 text-rose-200' };
    if (log.startsWith('[SQL#')) return { label: 'SQL', className: 'bg-amber-500/15 text-amber-300' };
    if (log.startsWith('[推理]')) return { label: '推理', className: 'bg-indigo-500/20 text-indigo-200' };
    if (log.startsWith('[SQL逻辑]')) return { label: 'SQL逻辑', className: 'bg-violet-500/20 text-violet-200' };
    if (log.startsWith('[预期验证]')) return { label: '验证', className: 'bg-sky-500/20 text-sky-200' };
    if (log.startsWith('[业务理解]')) return { label: '业务', className: 'bg-teal-500/20 text-teal-200' };
    if (log.startsWith('[置信度]')) return { label: '置信', className: 'bg-yellow-500/20 text-yellow-200' };
    if (log.startsWith('[局限]')) return { label: '局限', className: 'bg-orange-500/20 text-orange-200' };
    if (log.startsWith('Profiling table')) return { label: 'Profile', className: 'bg-blue-500/15 text-blue-300' };
    if (log.startsWith('Retrieving schema')) return { label: 'Schema', className: 'bg-purple-500/15 text-purple-300' };
    if (log.startsWith('Getting sample values')) return { label: 'Ground', className: 'bg-cyan-500/15 text-cyan-300' };
    if (log.startsWith('Executing SQL')) return { label: 'SQL', className: 'bg-amber-500/15 text-amber-300' };
    if (log.startsWith('Execution successful')) return { label: 'OK', className: 'bg-emerald-500/15 text-emerald-300' };
    if (log.includes('failed') || log.includes('Error')) return { label: 'Fix', className: 'bg-red-500/15 text-red-300' };
    if (log.startsWith('Submitting')) return { label: 'Result', className: 'bg-white/15 text-white' };
    return { label: 'Agent', className: 'bg-gray-500/15 text-gray-300' };
  };

  const testConnection = async (url: string) => {
    if (!url) return;
    setTestingConn(true);
    try {
      await ApiService.testConnector(url);
      showToast('Connection successful!', 'success');
    } catch (e: any) {
      showToast(e.response?.data?.error || e.message || 'Connection failed', 'error');
    } finally {
      setTestingConn(false);
    }
  };

  const [sqlName, setSqlName] = useState('');
  const [saveSqlSuccess, setSaveSqlSuccess] = useState(false);
  
  const [cronExpr, setCronExpr] = useState('0 9 * * *');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [scheduleSuccess, setScheduleSuccess] = useState(false);
  const [activeSavedSqlId, setActiveSavedSqlId] = useState<number | null>(null);

  const loadTaskById = useCallback(async (taskId: string, options?: { updateUrl?: boolean }) => {
    setActiveTab('main');
    setSelectedTaskId(taskId);
    setError(null);
    setSaveSqlSuccess(false);
    setScheduleSuccess(false);
    setActiveSavedSqlId(null);
    setLoadingTaskDetail(true);

    if (options?.updateUrl !== false) {
      setTaskIdInUrl(taskId);
    }

    try {
      const detail = await ApiService.getTask(taskId);
      setBusinessGoal(detail.business_goal);
      if (detail.connector_id) {
        setSelectedConnectorId(detail.connector_id);
      }
      if (detail.result) {
        setResult(detail.result);
        setAgentLogs(detail.result.logs || []);
      } else {
        setResult(null);
        setAgentLogs([]);
      }
    } catch (e: any) {
      setResult(null);
      setAgentLogs([]);
      setError(e.response?.data?.error || e.message || 'Failed to load task result');
    } finally {
      setLoadingTaskDetail(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      await Promise.all([fetchConnectors(), fetchTasks(), fetchJobs()]);
      const taskId = getTaskIdFromUrl();
      if (taskId) {
        await loadTaskById(taskId, { updateUrl: false });
      }
    };
    init();
  }, [loadTaskById]);

  useEffect(() => {
    const onPopState = () => {
      const taskId = getTaskIdFromUrl();
      if (taskId) {
        loadTaskById(taskId, { updateUrl: false });
      } else {
        setActiveTab('main');
        setBusinessGoal('');
        setResult(null);
        setAgentLogs([]);
        setSelectedTaskId(null);
        setError(null);
        setConfigExpanded(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [loadTaskById]);

  useEffect(() => {
    if (selectedTaskId && result) {
      setConfigExpanded(false);
    } else if (!selectedTaskId) {
      setConfigExpanded(true);
    }
  }, [selectedTaskId, result]);

  const selectedConnector = connectors.find(conn => conn.id === selectedConnectorId);

  const fetchConnectors = async () => {
    try {
      const data = await ApiService.getConnectors();
      setConnectors(data);
      setSelectedConnectorId(prev => {
        if (prev !== '' && data.some(conn => conn.id === prev)) return prev;
        return data.length > 0 ? data[0].id : '';
      });
    } catch (e) {
      console.error(e);
    }
  };

  const addConnector = async () => {
    if (!newConnName || !newConnUrl) return;
    try {
      await ApiService.addConnector(newConnName, newConnUrl);
      setNewConnName('');
      setNewConnUrl('');
      fetchConnectors();
    } catch (e) {
      console.error(e);
    }
  };

  const deleteConnector = async (id: number) => {
    try {
      await ApiService.deleteConnector(id);
      if (selectedConnectorId === id) setSelectedConnectorId('');
      fetchConnectors();
    } catch (e) {
      console.error(e);
    }
  };

  const startEditConnector = (conn: Connector) => {
    setEditingConnId(conn.id);
    setEditConnName(conn.name);
    setEditConnUrl(conn.db_url);
  };

  const cancelEditConnector = () => {
    setEditingConnId(null);
    setEditConnName('');
    setEditConnUrl('');
  };

  const updateConnector = async (id: number) => {
    if (!editConnName || !editConnUrl) return;
    try {
      await ApiService.updateConnector(id, editConnName, editConnUrl);
      setEditingConnId(null);
      fetchConnectors();
    } catch (e) {
      console.error(e);
    }
  };

  const fetchTasks = async () => {
    try {
      const data = await ApiService.getTasks();
      setTasks(data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchJobs = async () => {
    try {
      const data = await ApiService.getJobs();
      setJobs(data);
    } catch (e) {
      console.error(e);
    }
  };

  const runAgent = async () => {
    if (!selectedConnectorId) {
      setError('Please select a connector first. You can create one in Settings.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    setAgentLogs([]);
    setSelectedTaskId(null);
    setTaskIdInUrl(null, true);
    setSaveSqlSuccess(false);
    setScheduleSuccess(false);
    setActiveSavedSqlId(null);
    try {
      await ApiService.runAgentStream(Number(selectedConnectorId), businessGoal, (event) => {
        if (event.type === 'log') {
          setAgentLogs(prev => [...prev, event.message]);
        } else if (event.type === 'done') {
          setResult(event.result);
          setSelectedTaskId(event.result.taskId);
          setTaskIdInUrl(event.result.taskId, true);
          fetchTasks();
          setLoading(false);
        } else if (event.type === 'error') {
          setError(event.error);
          setLoading(false);
        }
      });
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  const saveSql = async () => {
    if (!result || !sqlName) return;
    try {
      const data = await ApiService.saveSql(result.taskId, sqlName, result.sql);
      setSaveSqlSuccess(true);
      setActiveSavedSqlId(data.id);
    } catch (e) {
      console.error(e);
    }
  };

  const scheduleJob = async () => {
    if (!activeSavedSqlId || !cronExpr) return;
    try {
      await ApiService.scheduleJob(activeSavedSqlId, cronExpr, webhookUrl);
      setScheduleSuccess(true);
      fetchJobs();
    } catch (e) {
      console.error(e);
    }
  };

  const selectTask = (task: Task) => {
    loadTaskById(task.id);
  };

  const startNewWorkspace = () => {
    setActiveTab('main');
    setBusinessGoal('');
    setResult(null);
    setAgentLogs([]);
    setSelectedTaskId(null);
    setError(null);
    setConfigExpanded(true);
    setTaskIdInUrl(null);
  };

  const copyTaskLink = async (taskId: string) => {
    try {
      await navigator.clipboard.writeText(getTaskShareUrl(taskId));
      showToast(`已复制任务 ${formatShortTaskId(taskId)} 链接`, 'success');
    } catch {
      showToast('复制链接失败', 'error');
    }
  };

  const chartConfig = result ? parseChartConfig(result.conclusion) : null;
  const chartDisplay = result ? getChartDisplayMeta(result.data, chartConfig) : null;
  const hasChartData = Boolean(chartDisplay?.rows.length);
  const findings = result ? parseFindings(result.conclusion) : [];
  const queryTrace = result ? parseQueryTrace(result.conclusion, result.queryTrace, result.logs) : [];
  const analysisPlan = result ? parseAnalysisPlan(result.conclusion) : '';
  const hasStructuredFindings = findings.length > 0;
  const narrative = result
    ? getNarrativeDisplay(result.conclusion, {
        hasChartData,
        hasStructuredFindings,
        chartTitle: chartConfig?.title,
        resultColumns: result.data[0] ? Object.keys(result.data[0]) : [],
      })
    : null;
  const agentReasoning = result ? sanitizeReasoning(parseAgentReasoning(result.conclusion)) : null;
  const reportMetrics = result && !hasChartData ? getReportMetrics(result.data, chartConfig) : [];
  const isNewWorkspace = !selectedTaskId;
  const isTaskDetailPage = Boolean(selectedTaskId && result);

  return (
    <div className="min-h-screen flex bg-secondary relative">
      
      {/* Toast Notification */}
      {toast && (
        <div className={`absolute top-6 right-6 px-4 py-3 rounded-md shadow-lg border flex items-center gap-3 z-50 animate-in slide-in-from-top-4 fade-in duration-300 ${
          toast.type === 'success' ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'
        }`}>
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
          <span className="text-sm font-medium">{toast.message}</span>
        </div>
      )}

      {/* Sidebar - Navigation */}
      <aside className="w-64 border-r border-border bg-secondary flex flex-col h-screen sticky top-0 overflow-hidden shrink-0 py-6 px-4">
        <div className="text-sm font-medium text-text-muted mb-4 px-3">Menu</div>
        
        <nav className="space-y-1 flex-1">
          <button 
            onClick={startNewWorkspace}
            className={`w-full text-left px-3 py-1.5 rounded-md text-sm transition-colors flex items-center gap-2 ${isNewWorkspace && activeTab === 'main' ? 'text-text font-medium bg-border/50' : 'text-text-muted hover:text-text hover:bg-border/30'}`}
          >
            <Plus size={14} />
            新建分析
          </button>
          <button 
            onClick={() => setActiveTab('settings')}
            className={`w-full text-left px-3 py-1.5 rounded-md text-sm transition-colors ${activeTab === 'settings' ? 'text-text font-medium bg-border/50' : 'text-text-muted hover:text-text hover:bg-border/30'}`}
          >
            Connectors
          </button>
        </nav>

        <div className="mt-8 space-y-1">
          <div className="text-sm font-medium text-text-muted mb-2 px-3">History</div>
          <div className="max-h-48 overflow-y-auto space-y-1">
            {tasks.map(task => (
              <button
                key={task.id}
                onClick={() => selectTask(task)}
                className={`w-full text-left px-3 py-1.5 rounded-md text-sm transition-colors flex items-center min-w-0 gap-1.5 ${
                  selectedTaskId === task.id
                    ? 'text-text font-medium bg-border/50'
                    : 'text-text-muted hover:text-text hover:bg-border/30'
                }`}
                title={`${task.id} ${task.business_goal}`}
              >
                <span className="font-mono text-[11px] text-text-muted shrink-0">{formatShortTaskId(task.id)}</span>
                <span className="truncate">{task.business_goal}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 space-y-1">
          <div className="text-sm font-medium text-text-muted mb-2 px-3">Active Jobs</div>
          <div className="max-h-48 overflow-y-auto space-y-1">
            {jobs.map(job => (
              <div key={job.id} className="px-3 py-1.5 text-sm text-text-muted truncate">
                {job.sql_name}
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 md:p-8 lg:p-10 overflow-y-auto h-screen bg-surface rounded-tl-2xl border-t border-l border-border shadow-sm m-2 ml-0">
        <div className="max-w-7xl mx-auto w-full">

          {activeTab === 'settings' ? (
            <section className="space-y-8 animate-in fade-in duration-300">
              <div className="space-y-4">
                <h2 className="text-sm font-medium text-text-muted">Database Connectors</h2>
                
                <div className="grid md:grid-cols-2 gap-4">
                  {/* Add New Card */}
                  <div className="bg-secondary border border-border rounded-lg p-4">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 bg-surface rounded-md flex items-center justify-center border border-border shadow-sm shrink-0">
                        <Plus size={24} className="text-text-muted" />
                      </div>
                      <div className="flex-1 space-y-2 min-w-0">
                        <input 
                          type="text" 
                          placeholder="Name (e.g. Prod DB)"
                          value={newConnName}
                          onChange={e => setNewConnName(e.target.value)}
                          className="w-full bg-surface border border-border rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-text-muted"
                        />
                        <input 
                          type="text" 
                          placeholder="postgres://..."
                          value={newConnUrl}
                          onChange={e => setNewConnUrl(e.target.value)}
                          className="w-full bg-surface border border-border rounded-md px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-text-muted"
                        />
                        <div className="flex justify-end gap-2 pt-1">
                          <button 
                            onClick={() => testConnection(newConnUrl)}
                            disabled={!newConnUrl || testingConn}
                            className="bg-surface border border-border hover:bg-border/50 text-text font-medium px-4 py-1.5 rounded-full text-xs transition-colors disabled:opacity-50 flex items-center gap-1.5"
                          >
                            {testingConn && newConnUrl ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />}
                            Test
                          </button>
                          <button 
                            onClick={addConnector}
                            disabled={!newConnName || !newConnUrl}
                            className="bg-text text-surface font-medium px-4 py-1.5 rounded-full text-xs disabled:opacity-50 hover:bg-text/90 transition-colors"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Existing Connectors */}
                  {connectors.map(conn => (
                    <div key={conn.id} className="bg-secondary border border-border rounded-lg p-4">
                      {editingConnId === conn.id ? (
                        <div className="flex items-start gap-4">
                          <div className="w-12 h-12 bg-surface rounded-md flex items-center justify-center border border-border shadow-sm shrink-0">
                            <Database size={24} className="text-text" />
                          </div>
                          <div className="flex-1 space-y-2 min-w-0">
                            <input 
                              type="text" 
                              value={editConnName}
                              onChange={e => setEditConnName(e.target.value)}
                              className="w-full bg-surface border border-border rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-text-muted"
                            />
                            <input 
                              type="text" 
                              value={editConnUrl}
                              onChange={e => setEditConnUrl(e.target.value)}
                              className="w-full bg-surface border border-border rounded-md px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-text-muted"
                            />
                            <div className="flex justify-end gap-2 pt-1">
                              <button 
                                onClick={() => testConnection(editConnUrl)}
                                disabled={!editConnUrl || testingConn}
                                className="bg-surface border border-border hover:bg-border/50 text-text font-medium px-4 py-1.5 rounded-full text-xs transition-colors disabled:opacity-50 flex items-center gap-1.5"
                              >
                                {testingConn && editConnUrl ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />}
                                Test
                              </button>
                              <button onClick={cancelEditConnector} className="bg-surface border border-border hover:bg-border/50 text-text font-medium px-4 py-1.5 rounded-full text-xs transition-colors">
                                Cancel
                              </button>
                              <button onClick={() => updateConnector(conn.id)} className="bg-text hover:bg-text/90 text-surface font-medium px-4 py-1.5 rounded-full text-xs transition-colors">
                                Save
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-4 h-full">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-12 h-12 bg-surface rounded-md flex items-center justify-center border border-border shadow-sm shrink-0">
                              <Database size={24} className="text-text" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-sm text-text truncate">{conn.name}</div>
                              <div className="text-xs text-text-muted truncate mt-0.5" title={conn.db_url}>{conn.db_url}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button 
                              onClick={() => startEditConnector(conn)}
                              className="bg-border hover:bg-border/80 text-text font-medium px-4 py-1.5 rounded-full text-xs transition-colors"
                            >
                              Edit
                            </button>
                            <button 
                              onClick={() => deleteConnector(conn.id)}
                              className="bg-border hover:bg-danger/10 hover:text-danger text-text font-medium px-4 py-1.5 rounded-full text-xs transition-colors"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ) : (
            <div className="space-y-8 animate-in fade-in duration-300">
              
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-sm font-medium text-text-muted">
                    {isNewWorkspace ? '新建分析' : '历史任务'}
                    {selectedTaskId && (
                      <span className="ml-2 font-mono text-text" title={selectedTaskId}>
                        {formatShortTaskId(selectedTaskId)}
                      </span>
                    )}
                  </h2>
                  <div className="flex items-center gap-3">
                    {!isNewWorkspace && (
                      <button
                        onClick={startNewWorkspace}
                        className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text transition-colors"
                      >
                        <Plus size={12} />
                        新建分析
                      </button>
                    )}
                    {selectedTaskId && (
                      <button
                        onClick={() => copyTaskLink(selectedTaskId)}
                        className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text transition-colors"
                        title="复制任务链接，刷新后可回到此任务"
                      >
                        <Link2 size={12} />
                        复制链接
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-secondary border border-border rounded-lg overflow-hidden">
                  <div className={`px-5 pt-5 space-y-3 ${isTaskDetailPage ? 'pb-4 border-b border-border' : 'pb-5'}`}>
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-medium text-text-muted">Target Database</label>
                      {selectedConnector ? (
                        <span className="text-[11px] text-success flex items-center gap-1">
                          <CheckCircle2 size={12} />
                          已选择 {selectedConnector.name}
                        </span>
                      ) : (
                        <span className="text-[11px] text-warning">请选择一个数据库</span>
                      )}
                    </div>
                    <div className="grid md:grid-cols-2 gap-4">
                      {connectors.map(conn => (
                        <button
                          type="button"
                          key={conn.id}
                          onClick={() => setSelectedConnectorId(conn.id)}
                          className={`text-left bg-secondary border rounded-lg p-4 flex items-center justify-between gap-4 transition-colors ${selectedConnectorId === conn.id ? 'border-text ring-1 ring-text' : 'border-border hover:border-text-muted'}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-12 h-12 bg-surface rounded-md flex items-center justify-center border border-border shadow-sm shrink-0">
                              <Database size={24} className={selectedConnectorId === conn.id ? 'text-text' : 'text-text-muted'} />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-sm text-text truncate">{conn.name}</div>
                              <div className="text-xs text-text-muted truncate mt-0.5">{conn.db_url}</div>
                            </div>
                          </div>
                          {selectedConnectorId === conn.id && <CheckCircle2 size={20} className="text-text shrink-0" />}
                        </button>
                      ))}
                    </div>
                    {connectors.length === 0 && (
                      <p className="text-xs text-warning">暂无连接器，请前往 Connectors 添加数据库。</p>
                    )}
                    {connectors.length === 1 && (
                      <p className="text-xs text-text-muted">当前仅有一个数据库。如需切换，请先在 Connectors 中添加更多连接器。</p>
                    )}
                  </div>

                  {isTaskDetailPage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfigExpanded(prev => !prev)}
                        className="w-full flex items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-border/20 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-text-muted">Business Goal</div>
                          <div className="text-sm text-text truncate mt-0.5">
                            {businessGoal || '点击展开查看或修改业务目标'}
                          </div>
                        </div>
                        <ChevronDown
                          size={16}
                          className={`text-text-muted transition-transform shrink-0 ${configExpanded ? 'rotate-180' : ''}`}
                        />
                      </button>

                      {configExpanded && (
                        <div className="px-5 pb-5 space-y-4 border-t border-border pt-5">
                          <textarea
                            value={businessGoal}
                            onChange={(e) => setBusinessGoal(e.target.value)}
                            className="w-full bg-surface border border-border rounded-md px-3 py-3 text-sm focus:outline-none focus:border-text-muted min-h-[80px] resize-none"
                            placeholder="e.g. 找到数据库中的数据上的问题，比如不合理的空值等"
                          />
                          <div className="flex items-center justify-between pt-1">
                            <div className="text-xs text-danger">{error}</div>
                            <button
                              onClick={runAgent}
                              disabled={loading || !selectedConnectorId || !businessGoal}
                              className="bg-text hover:bg-text/90 text-surface font-medium px-5 py-2 rounded-full text-sm flex items-center gap-2 transition-colors disabled:opacity-50"
                            >
                              {loading ? <Loader2 className="animate-spin" size={14} /> : <Play size={14} fill="currentColor" />}
                              {loading ? 'Processing...' : '重新运行'}
                            </button>
                          </div>
                        </div>
                      )}

                      {!configExpanded && (
                        <div className="px-5 pb-3 flex items-center justify-between gap-3 border-t border-border pt-3">
                          <div className="text-xs text-text-muted truncate">可展开修改目标后重新运行</div>
                          <button
                            onClick={runAgent}
                            disabled={loading || !selectedConnectorId || !businessGoal}
                            className="bg-text hover:bg-text/90 text-surface font-medium px-4 py-1.5 rounded-full text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
                          >
                            {loading ? <Loader2 className="animate-spin" size={12} /> : <Play size={12} fill="currentColor" />}
                            {loading ? 'Processing...' : '重新运行'}
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="px-5 pb-5 space-y-4">
                      <div className="space-y-2">
                        <label className="text-xs font-medium text-text-muted">Business Goal</label>
                        <textarea
                          value={businessGoal}
                          onChange={(e) => setBusinessGoal(e.target.value)}
                          className="w-full bg-surface border border-border rounded-md px-3 py-3 text-sm focus:outline-none focus:border-text-muted min-h-[100px] resize-none"
                          placeholder="e.g. 按项目统计代码添加行数，并用图表展示"
                        />
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <div className="text-xs text-danger">{error}</div>
                        <button
                          onClick={runAgent}
                          disabled={loading || !selectedConnectorId || !businessGoal}
                          className="bg-text hover:bg-text/90 text-surface font-medium px-5 py-2 rounded-full text-sm flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          {loading ? <Loader2 className="animate-spin" size={14} /> : <Play size={14} fill="currentColor" />}
                          {loading ? 'Processing...' : 'Run Agent'}
                        </button>
                      </div>
                      {selectedConnectorId && !businessGoal && (
                        <p className="text-xs text-text-muted">先选择数据库，再输入业务目标，然后点击 Run Agent。</p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {loadingTaskDetail && (
                <div className="flex items-center gap-2 text-sm text-text-muted">
                  <Loader2 className="animate-spin" size={14} />
                  Loading task result...
                </div>
              )}

              {selectedTaskId && !loadingTaskDetail && !result && !loading && (
                <div className="bg-warning/10 border border-warning/20 text-warning rounded-lg px-4 py-3 text-sm">
                  此历史任务未保存执行结果（可能是升级前的旧任务）。可点击 Run Agent 重新运行，新任务会自动保存结果。
                </div>
              )}

              {/* Agent Logs Section */}
              {agentLogs.length > 0 && (
                <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <h2 className="text-sm font-medium text-text-muted flex items-center gap-2">
                    <Terminal size={14} />
                    Agent Process
                  </h2>
                  <div className="bg-black text-gray-300 border border-border rounded-lg p-4 text-xs overflow-y-auto max-h-[360px] space-y-2">
                    {agentLogs.map((log, i) => {
                      const meta = getAgentLogMeta(log);
                      return (
                      <div key={i} className="grid grid-cols-[72px_1fr] gap-3 items-start">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium text-center ${meta.className}`}>
                          {meta.label}
                        </span>
                        <pre className="font-mono whitespace-pre-wrap break-words text-gray-300 leading-relaxed">{log}</pre>
                      </div>
                      );
                    })}
                    {loading && (
                      <div className="grid grid-cols-[72px_1fr] gap-3 animate-pulse">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium text-center bg-gray-500/15 text-gray-300">
                          Running
                        </span>
                        <span className="font-mono">Agent 执行中，等待下一步...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Results Section */}
              {result && (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-10">

                  <div className="space-y-4">
                    <h2 className="text-sm font-medium text-text-muted flex items-center gap-2">
                      <BarChart3 size={14} />
                      Visual Report
                    </h2>
                    <div className="bg-secondary border border-border rounded-lg p-5 space-y-5">
                      {!hasChartData && (
                        <div className="grid md:grid-cols-4 gap-3">
                          {reportMetrics.length > 0 ? (
                            reportMetrics.map(metric => (
                              <div key={metric.key} className="bg-surface border border-border rounded-lg p-4">
                                <div className="text-[11px] text-text-muted truncate" title={metric.key}>{metric.key}</div>
                                <div className="text-2xl font-semibold text-text mt-2">{formatMetric(metric.value)}</div>
                              </div>
                            ))
                          ) : (
                            <div className="md:col-span-4 bg-surface border border-border rounded-lg p-4 text-sm text-text-muted">
                              {chartDisplay?.isEmpty
                                ? '查询未返回数据，无法生成指标卡片。'
                                : '当前结果中没有可用的数值字段。'}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="grid lg:grid-cols-[1.1fr_0.9fr] gap-5">
                        <div className="bg-surface border border-border rounded-lg p-4 min-h-[280px] flex flex-col">
                          <div className="flex items-center justify-between mb-4 gap-3">
                            <div className="text-sm font-medium text-text">
                              {chartConfig?.title || 'Chart Overview'}
                            </div>
                            {chartDisplay && chartDisplay.rows.length > 0 && (
                              <div className="text-[11px] text-text-muted shrink-0">
                                显示 {chartDisplay.rows.length} / {result.data.length} 条
                              </div>
                            )}
                          </div>
                          {chartDisplay && chartDisplay.rows.length > 0 ? (
                            <div className="space-y-3 overflow-y-auto max-h-[420px] pr-1">
                              {chartDisplay.rows.map((row, index) => (
                                <div key={`${row.label}-${index}`} className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-3 text-xs">
                                    <span className="text-text-muted truncate" title={row.label}>{row.label}</span>
                                    <span className="font-mono text-text">{formatMetric(row.value)}</span>
                                  </div>
                                  <div className="h-2 bg-secondary border border-border rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-text rounded-full transition-all"
                                      style={{ width: `${row.pct}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="flex-1 min-h-[220px] flex items-center justify-center text-sm text-text-muted text-center px-4">
                              {chartDisplay?.isEmpty
                                ? '查询未返回数据，Agent 无法生成图表。'
                                : '结果数据无法映射为图表，请检查列名或数据格式。'}
                            </div>
                          )}
                        </div>

                        <div className="bg-surface border border-border rounded-lg p-4 min-h-[280px] overflow-auto">
                          <div className="text-sm font-medium text-text mb-3">
                            {hasStructuredFindings ? '分析结论与证据' : hasChartData ? '关键洞察' : 'Narrative Insight'}
                          </div>
                          <div className="text-sm text-text leading-relaxed space-y-4">
                            {analysisPlan && (
                              <div className="border border-border rounded-md p-3 bg-secondary/40">
                                <div className="text-xs text-text-muted mb-2">分析计划</div>
                                <div className="prose prose-sm max-w-none prose-headings:text-text prose-p:text-text prose-strong:text-text prose-li:text-text prose-ol:text-text prose-ul:text-text">
                                  <ReactMarkdown>{analysisPlan}</ReactMarkdown>
                                </div>
                              </div>
                            )}
                            {hasStructuredFindings ? (
                              <div className="space-y-3">
                                {findings.map(finding => {
                                  const evidence = queryTrace.find((step: QueryTraceStep) => step.step === finding.evidence_sql_step);
                                  return (
                                    <details key={finding.id} className="border border-border rounded-md bg-secondary/30 group">
                                      <summary className="cursor-pointer px-3 py-2 text-xs list-none flex items-center justify-between gap-2">
                                        <span className="font-medium">
                                          {finding.severity ? `[${finding.severity}] ` : ''}{finding.title}
                                        </span>
                                        <span className="text-text-muted shrink-0">SQL#{finding.evidence_sql_step}</span>
                                      </summary>
                                      <div className="px-3 pb-3 space-y-2 text-xs">
                                        <p>{finding.summary}</p>
                                        {finding.evidence_metrics && Object.keys(finding.evidence_metrics).length > 0 && (
                                          <div className="font-mono text-[11px] text-text-muted whitespace-pre-wrap">
                                            {JSON.stringify(finding.evidence_metrics, null, 2)}
                                          </div>
                                        )}
                                        {evidence && (
                                          <pre className="bg-black/80 text-gray-300 rounded p-2 overflow-x-auto text-[10px] whitespace-pre-wrap">
                                            {evidence.sql}
                                          </pre>
                                        )}
                                      </div>
                                    </details>
                                  );
                                })}
                              </div>
                            ) : (
                              <>
                                {agentReasoning && (
                                  <div className="space-y-2 text-xs border border-border rounded-md p-3 bg-secondary/40">
                                    {agentReasoning.business_understanding && (
                                      <p><span className="text-text-muted">业务理解：</span>{agentReasoning.business_understanding}</p>
                                    )}
                                    {agentReasoning.confidence && (
                                      <p><span className="text-text-muted">置信度：</span>{agentReasoning.confidence}</p>
                                    )}
                                    {agentReasoning.limitations && (
                                      <p><span className="text-text-muted">局限：</span>{agentReasoning.limitations}</p>
                                    )}
                                  </div>
                                )}
                                <div className="prose prose-sm max-w-none prose-headings:text-text prose-p:text-text prose-strong:text-text prose-li:text-text prose-table:text-xs">
                                  {narrative?.text ? (
                                    <ReactMarkdown>{narrative.text}</ReactMarkdown>
                                  ) : narrative?.usedFallback ? (
                                    <span className="text-text-muted">
                                      {narrative.strippedUnsupported
                                        ? '已隐藏无依据的推测性描述。请查看 Agent Process 中的推理与 SQL 证据。'
                                        : '数据已在左侧图表展示，无额外可证实结论。'}
                                    </span>
                                  ) : (
                                    <span className="text-text-muted">Agent 未返回分析结论。</span>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <h2 className="text-sm font-medium text-text-muted">
                      {queryTrace.length > 1 ? 'SQL 证据链' : 'Generated Task Code'}
                    </h2>
                    {queryTrace.length > 0 ? (
                      <div className="space-y-2">
                        {queryTrace.map((step: QueryTraceStep) => (
                          <details key={step.step} className="bg-secondary border border-border rounded-lg group">
                            <summary className="cursor-pointer select-none px-4 py-3 text-sm text-text-muted hover:text-text transition-colors list-none flex items-center justify-between">
                              <span>SQL#{step.step} · {step.rowCount} rows</span>
                              <ChevronDown size={14} className="text-text-muted transition-transform group-open:rotate-180" />
                            </summary>
                            <div className="px-4 pb-4 space-y-2">
                              {step.intent && <p className="text-xs text-text-muted">意图：{step.intent}</p>}
                              {step.business_logic && <p className="text-xs text-text-muted whitespace-pre-wrap">逻辑：{step.business_logic}</p>}
                              <pre className="bg-surface border border-border p-3 rounded-md overflow-x-auto font-mono text-[11px] text-text-muted max-h-[220px]">
                                <code>{step.sql}</code>
                              </pre>
                            </div>
                          </details>
                        ))}
                      </div>
                    ) : (
                    <div className="bg-secondary border border-border rounded-lg p-5 flex flex-col min-h-[200px]">
                      <pre className="bg-surface border border-border p-3 rounded-md overflow-x-auto font-mono text-[11px] flex-1 text-text-muted max-h-[220px]">
                        <code>{result.sql}</code>
                      </pre>
                      <div className="mt-4 flex gap-2">
                        <input 
                          type="text" 
                          placeholder="Name this task (e.g. Daily Top Users)"
                          value={sqlName}
                          onChange={e => setSqlName(e.target.value)}
                          className="flex-1 bg-surface border border-border rounded-md px-3 py-1.5 text-xs focus:outline-none focus:border-text-muted"
                        />
                        <button 
                          onClick={saveSql}
                          disabled={!sqlName || saveSqlSuccess}
                          className="bg-border hover:bg-border/80 text-text font-medium px-4 py-1.5 rounded-md text-xs transition-colors disabled:opacity-50"
                        >
                          {saveSqlSuccess ? 'Saved' : 'Save Task'}
                        </button>
                      </div>
                    </div>
                    )}

                    {result.data.length > 0 && (
                      <details className="bg-secondary border border-border rounded-lg group">
                        <summary className="cursor-pointer select-none px-5 py-3 text-sm text-text-muted hover:text-text transition-colors list-none flex items-center justify-between">
                          <span>
                            {hasChartData
                              ? `查看原始数据（${result.data.length} 行，默认折叠）`
                              : `Data Preview（${Math.min(result.data.length, DATA_PREVIEW_ROW_LIMIT)} / ${result.data.length} 行）`}
                          </span>
                          <ChevronDown size={14} className="text-text-muted transition-transform group-open:rotate-180" />
                        </summary>
                        <div className="px-5 pb-5">
                          <div className="overflow-auto border border-border rounded-md bg-surface max-h-[280px]">
                            <table className="w-full text-left text-[11px] font-mono">
                              <thead className="bg-secondary text-text-muted sticky top-0">
                                <tr>
                                  {Object.keys(result.data[0]).map(key => (
                                    <th key={key} className="px-3 py-2 border-b border-border font-medium">{key}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {(hasChartData ? result.data : result.data.slice(0, DATA_PREVIEW_ROW_LIMIT)).map((row, i) => (
                                  <tr key={i} className="border-b border-border last:border-0 hover:bg-secondary/30">
                                    {Object.values(row).map((val: any, j) => (
                                      <td key={j} className="px-3 py-2 whitespace-nowrap text-text-muted">
                                        {val === null ? 'NULL' : String(val)}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </details>
                    )}
                  </div>

                  {activeSavedSqlId && (
                    <div className="space-y-4">
                      <h2 className="text-sm font-medium text-text-muted">Schedule Automation</h2>
                      <div className="bg-secondary border border-border rounded-lg p-5 flex items-end gap-4">
                        <div className="flex-1 space-y-2">
                          <label className="text-xs font-medium text-text-muted">Cron Expression</label>
                          <input 
                            type="text" 
                            value={cronExpr}
                            onChange={e => setCronExpr(e.target.value)}
                            className="w-full bg-surface border border-border rounded-md px-3 py-2 font-mono text-sm focus:outline-none focus:border-text-muted"
                          />
                        </div>
                        <div className="flex-1 space-y-2">
                          <label className="text-xs font-medium text-text-muted">Feishu Webhook URL</label>
                          <input 
                            type="text" 
                            value={webhookUrl}
                            onChange={e => setWebhookUrl(e.target.value)}
                            className="w-full bg-surface border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-text-muted"
                          />
                        </div>
                        <button 
                          onClick={scheduleJob}
                          disabled={scheduleSuccess}
                          className="bg-text hover:bg-text/90 text-surface font-medium px-5 py-2 rounded-md text-sm transition-colors disabled:opacity-50 h-[38px]"
                        >
                          {scheduleSuccess ? 'Scheduled' : 'Create Job'}
                        </button>
                      </div>
                    </div>
                  )}

                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
