<template>
  <div class="mneme-tab-body">
    <div class="mneme-help-layout">
      <aside class="mneme-help-toc">
        <div class="mneme-section-title">目录</div>
        <button
          v-for="item in toc"
          :key="item.id"
          class="mneme-help-toc-link"
          @click="jump(item.id)"
        >
          {{ item.label }}
        </button>
      </aside>

      <div class="mneme-help-content">
        <div class="mneme-section-title">使用说明</div>

        <h3 id="help-what" class="mneme-help-title">Mneme 是什么</h3>
        <p class="mneme-entry-body">
          一个卷宗式记忆插件。每轮对话结束后，模型会在回复末尾附带一小段结构化记忆，插件把它收进账本；记忆块只从发给模型的内容里剔除，聊天记录本身保留；下一次生成前，再把相关记忆注入提示词。
        </p>

        <h3 id="help-tabs" class="mneme-help-title">五个标签页</h3>
        <p class="mneme-entry-body">
          <b>记忆</b>：每条 AI 回复一条摘要；满 10 条自动封卷成册。页面顶部可快速切换摘要来源，
          末尾的「留存档案」保存封卷时的完整条目。<br />
          <b>羁绊</b>：好感度、角色对 user 的印象、重要事件，以及相处相识经历与关键节点。<br />
          <b>提示词</b>：把提示词与设置存成多份命名配置，点击切换；设置快照需手动「应用设置」。<br />
          <b>道具</b>：获得的物品、来源与作用。<br />
          <b>剧情线</b>：解析角色卡与世界书得到的一条折叠时间轴，默认只给模型「当前节点」。
        </p>

        <h3 id="help-api" class="mneme-help-title">副 API</h3>
        <p class="mneme-entry-body">
          右上角 <b>⇄</b> 按钮。默认由主模型在正文末尾写 MNEME 块；切到「副 API」后，
          每轮回复会单独请求一条总结，主模型不再写记录块。<br /><br />
          副 API 支持酒馆连接配置与自定义 OpenAI 兼容端点。连接配置下拉会列出
          <b>Hermes API 管理里的全部配置</b>，选中后可直接切换模型；模型下拉会读取
          Hermes 已拉取的模型缓存。密钥由酒馆「连接配置管理」保管，Mneme 直接调用，
          不会复制明文。<br /><br />
          每条副 API 可单独绑定提示词，并设置温度、top_p、最大输出、超时与重试次数。
          初始羁绊 / 剧情线解析也跟随这里的来源。右上角 ⇄ 面板内有 Hermes 的插件说明与安装指南。<br /><br />
          副 API 模式下，如果主模型仍然在正文里写了 MNEME 块，插件会从 `mes` 与当前 swipe
          中删除并保存，不采信该块；编辑消息时也会清块并把旧摘要标记为可能过期。
        </p>

        <h3 id="help-worldbook" class="mneme-help-title">世界书注入</h3>
        <p class="mneme-entry-body">
          设置 → 记忆注入，可把「扩展提示词」换成「世界书」。插件会按
          <b>当前聊天 + 角色</b> 自动创建一本 `Mneme·角色·聊天` 世界书，并绑定为聊天世界书。<br /><br />
          条目结构：开场、记录要求、长期记忆、短期记忆（常驻），重要记忆、永久记忆、永久物品、
          相处经历、羁绊（关键词触发）。短期记忆满卷后自动总结成复盘并追加到长期记忆。<br /><br />
          羁绊条目包含每个角色的好感、印象、相处总述与最近事件；旧版「角色印象」条目会被删除。<br /><br />
          在「世界书」注入模式下，打开聊天会自动把 `Mneme·角色·聊天` 绑定为该聊天的世界书，
          原聊天世界书会被解除绑定（文件保留）；切回「扩展提示词」或点「恢复原世界书」时会恢复。
          世界书写入失败时会自动退回扩展提示词，避免记忆断档。
        </p>

        <h3 id="help-send" class="mneme-help-title">发给模型的到底是什么</h3>
        <p class="mneme-entry-body">
          主模型看到的是<b>完整的记忆账本</b> + 最近 N 轮用户消息及其之后的原始对话（N 由
          「发给主模型的原始对话轮数」设置）。<br />
          副 API 只在每条回复后看<b>最后 10 条消息（≤12000 字）</b> + 账本最后 10 条 +
          最后 3 卷复盘，和 N 无关。<br />
          主模型模式下只改发给模型的内容，不删除、不改写聊天楼层；副 API 模式下，
          主模型多写的记忆块会从聊天正文与当前 swipe 中删除。
        </p>

        <h3 id="help-retention" class="mneme-help-title">留存档案与重新归档</h3>
        <p class="mneme-entry-body">
          每次封卷时，插件会把这一卷的<b>完整条目原样复制</b>一份到「留存档案」。留存档案不压缩、
          不参与注入，只用于查看和重新归档；已封卷宗仍按原来的复盘参与注入。<br /><br />
          「记忆」页末尾按设置的分组卷数折叠展示留存档案。已封卷宗复盘右上角的「重新归档」
          会用副 API 读取留存档案里的完整条目，重新生成 150–200 字复盘，并标记为非自动归档。
          没有可用副 API 时按钮不可用。<br /><br />
          世界书模式下还会生成一条默认关闭的 `Mneme·留存档案` 常量条目；在酒馆里手动开启后，
          后续同步会保留开启状态。
        </p>

        <h3 id="help-opening" class="mneme-help-title">开场白</h3>
        <p class="mneme-entry-body">
          新聊天会自动收录开场白，并作为<b>Mneme·开场</b>常驻注入；即使原始对话被裁到只剩最后一轮，
          它也还在。<br />
          摘要来源设为副 API 时，插件会异步把开场白提炼成一条正式记忆，占用卷宗条数；
          提炼失败时原文继续兜底注入。
        </p>

        <h3 id="help-acquaintance" class="mneme-help-title">相处相识经历</h3>
        <p class="mneme-entry-body">
          在羁绊页展开某个角色，可填写「相处相识经历」总述与关键节点。提示词模式下会注入
          <code>&lt;Mneme·相处经历&gt;</code> 区块；世界书模式下会写入关键词触发的
          <code>Mneme·相处经历</code> 条目。
        </p>

        <h3 id="help-faq" class="mneme-help-title">常见问题</h3>
        <p class="mneme-entry-body">
          <b>模型没有输出记忆怎么办？</b><br />
          面板会给出提示。可在「记忆」标签点「新增」补录；正文不会受任何影响。<br /><br />
          <b>为什么聊天里还能看到记忆块？</b><br />
          主模型模式下，记忆块只在对模型生成时剔除，不会删除或改写聊天记录；设置里的
          「发给主模型的原始对话轮数」也只减少发给主模型的原始对话，不会隐藏聊天楼层。
          副 API 模式下，主模型多写的记忆块会被插件从正文与当前 swipe 中删除。<br /><br />
          <b>羁绊什么时候生成？</b><br />
          默认关闭。开启「生成第一条记忆时解析羁绊」后，第一条普通记忆落账时会补全角色卡 /
          世界书里的角色羁绊；也可在剧情线标签点「仅解析初始羁绊」。已有羁绊不会被覆盖，
          只补缺失角色。<br /><br />
          <b>剧情线什么时候生成？</b><br />
          默认关闭。可在设置里开启「新聊天自动生成剧情线」，或在「剧情线」标签手动点
          「重新解析时间轴」。<br /><br />
          <b>记忆存在哪里？</b><br />
          存在当前聊天的元数据里，导出聊天时一并带走；换聊天互不影响。<br /><br />
          <b>会不会剧透？</b><br />
          时间轴在面板里默认折叠；注入给模型的默认只有「当前节点」，并附带禁止说破的约束。<br /><br />
          <b>删了消息会怎样？</b><br />
          插件按正文指纹重新对齐：还存在的消息保留记忆，被删掉的条目连同其羁绊事件一起移除。
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const toc = [
  { id: 'help-what', label: 'Mneme 是什么' },
  { id: 'help-tabs', label: '五个标签页' },
  { id: 'help-api', label: '副 API' },
  { id: 'help-worldbook', label: '世界书注入' },
  { id: 'help-send', label: '发给模型的内容' },
  { id: 'help-opening', label: '开场白' },
  { id: 'help-acquaintance', label: '相处相识经历' },
  { id: 'help-retention', label: '留存档案与重新归档' },
  { id: 'help-faq', label: '常见问题' },
];

function jump(id: string): void {
  const container = document.querySelector('.mneme-body');
  const target = document.getElementById(id);
  if (!container || !target) return;
  const top =
    target.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop -
    8;
  container.scrollTo({ top, behavior: 'smooth' });
}
</script>
