# Data-PI: Text-to-Task 数据分析 Agent 系统

## 系统目标

Data-PI 不是单纯的 Text-to-SQL Demo，而是一个面向业务目标的 Text-to-Task Agent 系统。用户选择一个数据库连接器，输入自然语言目标，例如“找到数据库中的数据问题”，系统会让 Agent 自主完成业务理解、SQL 生成、只读执行、错误修正和结论输出。

系统输出包括：
- Agent 执行过程：Schema、Profiling、SQL 执行、修正和提交结果等阶段日志。
- 中间产物：可保存和定时执行的 SQL。
- 最终结果：图表化业务报告，包括关键指标卡、自动生成图表、文字洞察、查询数据预览和证据 SQL。

## 参考项目

- [earendil-works/pi](https://github.com/earendil-works/pi)：作为 Agent runtime 和模型调用底座，使用 `@earendil-works/pi-agent-core` 的 `Agent`、`AgentTool`、事件订阅和工具执行能力。
- [HKUSTDial/DeepEye-SQL](https://github.com/HKUSTDial/DeepEye-SQL)：参考其“把 Text-to-SQL 视作软件工程过程”的核心思想，包括 Grounding、候选生成、执行验证、自我修正和最终选择。
- [bergside/awesome-design-skills](https://github.com/bergside/awesome-design-skills)：参考其 Agentic UI 思路，强调过程可见、结果可读、交互简洁。

## 当前能力

### Agent 能力

后端核心位于 `backend/src/agent/sqlAgent.ts`。当前 Agent 暴露以下原生工具：
- `get_schema`：获取数据库 Schema，帮助 Agent 判断相关表和字段。
- `get_sample_values`：按需获取字段样本值，用于 value grounding。
- `profile_data`：对 Agent 选择的相关表做语义剖析，包括行数、样本数据、数值/日期字段的最小值与最大值。
- `execute_sql`：执行只读 SQL，并把结果或错误反馈给 Agent。
- `submit_final_result`：提交最终业务结论，并结束 Agent Loop。

Agent 的基本流程：
1. 根据用户目标和 Schema 判断相关表。
2. 先调用 `profile_data` 理解数据分布和业务语义。
3. 再生成 SQL，并用 `execute_sql` 做执行验证。
4. 如 SQL 出错，利用数据库错误信息进行修正。
5. 基于执行结果调用 `submit_final_result` 输出结论。

### 可用性与安全边界

- Target DB 只作为被分析数据库使用，系统表不会写入用户数据库。
- 系统元数据写入独立的 System DB，包括 Connectors、Tasks、Saved SQL 和 Scheduled Jobs。
- `execute_sql` 限制为只读查询，仅允许 `SELECT` / `WITH`，拒绝 DDL、DML、多语句和危险关键字。
- 表名和字段名通过标识符校验与安全引用处理，避免模型工具参数直接拼接造成风险。
- 模型、Provider、Base URL 和 API Key 均通过环境变量配置，不能在代码中写死。

### UI 交互

- 左侧展示历史任务和定时任务，支持回到历史目标继续分析。
- Connector 设置支持创建、编辑、删除和连接测试，并用 toast 显示成功或失败。
- Run Agent 后通过 SSE 实时展示 Agent Process，不让用户长时间等待黑盒结果。
- Agent Process 按阶段标记日志，例如 Profile、Schema、SQL、OK、Fix、Result。
- 最终报告采用统一的图表化布局：上方展示关键指标卡，中间展示基于查询结果自动生成的条形图，右侧展示文字洞察；SQL 和数据预览作为证据区保留，方便保存和复用。

## 生产级演进方向

当前系统已经有 `profile_data` 业务理解前置阶段，但仍需继续增强：

1. **多表自动路由**：Agent 不应扫描全库所有表，而应根据目标和 Schema 选择相关表，再按需 profiling。
2. **业务语义推理**：统计学异常不等于业务异常。Agent 需要结合字段名、样本、分布和世界知识判断是否真的是数据问题。
3. **置信度和证据链**：最终报告应明确每个结论的证据 SQL、样本、影响范围和置信度。
4. **工具预算控制**：限制单次任务最大工具调用次数、最大返回行数和最大执行时长，避免生产库压力过大。
5. **只读账号要求**：用户连接器应默认使用只读数据库账号，系统不依赖目标库写权限。

## pi Agent 开发规范

- 不要把流程只写在 Prompt 里；业务能力应尽量沉淀为 `AgentTool`。
- Tool 参数必须有 Schema，并在后端再次做运行时校验。
- Tool 只能返回必要数据，避免把大表结果直接塞进模型上下文。
- 模型输出不能直接信任，SQL 必须经过只读校验和执行验证。
- 不允许在代码里硬编码具体用户表名、字段值、数据库连接串或模型名称。
- Agent 日志应面向用户展示“阶段和证据”，而不是刷 token 级别的思考片段。

## 技术栈

- 前端：React, Vite, Tailwind CSS v4, Lucide React, React-Markdown。
- 后端：Node.js, Express, TypeScript, `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`。
- System DB：PostgreSQL，用于系统元数据。
- Target DB：用户业务数据库，系统只做只读探查和查询。

## 快速开始

### 1. 环境配置

在 `backend/.env` 中配置大模型和系统数据库：
```env
AGENT_MODEL_ID=claude-sonnet-4-6
AGENT_MODEL_API=openai-completions
AGENT_MODEL_PROVIDER=openai
AGENT_MODEL_NAME="Claude Sonnet 4.6"
OPENAI_API_KEY=your_api_key_here
OPENAI_BASE_URL=your_base_url_here
PORT=3001
SYSTEM_DB_URL=postgres://pi_user:pi_password@localhost:25432/pi_system
```

### 2. 启动系统数据库
```bash
docker-compose up -d
```

### 3. 启动后端服务
```bash
cd backend
npm install
npm run dev
```

### 4. 启动前端服务
```bash
cd frontend
npm install
npm run dev
```