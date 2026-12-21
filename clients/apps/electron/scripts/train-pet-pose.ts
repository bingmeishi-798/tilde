import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadPoseEncoder } from "../src/main/modules/desktop-pet/pose-encoder";

// Labeled training data for the E5 classifier head. Run from the Electron package:
// pnpm exec tsx scripts/train-pet-pose.ts
const examples = {
  none: [
    "今天有点困，想早点睡",
    "刚才我看起来像睡着了一样",
    "这个结果让我很吃惊",
    "我现在很生气，你怎么看",
    "终于做完了，我很高兴",
    "你能帮我做些什么",
    "帮我打开终端并看看日志",
    "请先分析问题，再修改文件，最后跑测试",
    "帮我想想这段话怎么写",
    "你在想什么呢",
    "我觉得你很有趣",
    "你能把这段回复再说一次吗",
    "猪猪侠在动画里叉腰站着",
    "我先休息一会，再继续做饭",
    "请保存设置",
    "请给我讲个故事",
    "你能翻个跟头吗",
    "表格里有三个动作按钮",
    "这个表情包我很喜欢",
    "我要离开了，一会回来",
    "I was really surprised by the result.",
    "Can you fix the settings and check the logs?",
    "I'm proud and happy today.",
    "I need to rest for a minute.",
    "Think carefully before answering.",
    "Open the command line, then show the file.",
  ],
  describe: [
    "你都会些什么动作",
    "能介绍一下你支持的桌宠动作吗",
    "你有哪些表情可以展示",
    "列一下你会摆的造型",
    "给我讲讲眨眼这个词是什么意思",
    "眨眼和闭眼分别有什么区别",
    "台词里说先托腮然后装睡，这句话怎么翻译",
    "告诉我动画里的猪猪侠怎么叉腰",
    "装睡这个动作是怎么画出来的",
    "这个角色为什么摆出战斗姿势",
    "怎么用英语说手叉腰",
    "用先眨眼再叉腰造句",
    "听说你很会摆造型",
    "What poses can you do?",
    "Tell me about your animations.",
    "What does it mean to blink?",
    "Translate the phrase about standing with hands on hips.",
    "What is the difference between winking and blinking?",
    "Why does the character make a surprised face in the cartoon?",
    "Explain why the mascot pretends to sleep.",
  ],
  refrain: [
    "先别摆动作，跟我说说你会哪些",
    "我不要你表演，继续聊天",
    "你不用眨眼，保持安静",
    "请先别叉腰",
    "这次不要装睡",
    "不要做出吃惊的样子",
    "别生气，先休息一下",
    "先不要做表情，等我说完",
    "不用摆动作给我看",
    "不要连续表演那些动作",
    "请不要先眨眼再摆战斗造型",
    "别做得意的动作",
    "Don't do a pose right now.",
    "Please don't blink or make faces.",
    "I don't want you to pretend to sleep.",
    "Don't rest your chin or put your hands on your hips.",
    "No need to perform the animations.",
    "Stop making the victory face.",
  ],
  ordered: [
    "先眨眼，然后托腮，再做个开心的表情",
    "我想看你从叉腰变成装睡",
    "试试先做出很惊讶的样子然后得意一下",
    "先露出开心的表情，再做个战斗动作，最后打个瞌睡",
    "给我轮流表演叉腰、托腮和眨眼",
    "先来个得意的然后来个生气的",
    "可以先站着叉腰接着假装睡着吗",
    "请把惊讶、生气、开心的样子依次演一遍",
    "眨一下眼再叉腰",
    "先不要摆战斗姿势，摆个开心的，再托腮",
    "不用装睡，先给我做个得意的表情再叉腰",
    "给我眨眨眼，然后展示两个你会的动作",
    "先别眨眼，给我摆个托腮的样子",
    "让你先托腮沉思一会，再来一个吃惊的表情",
    "先给我摆个战斗造型，接着眨两下眼，最后叉腰",
    "请你先装睡再露出得意的表情",
    "Blink, then strike a battle pose.",
    "First rest your chin on your hand, then do a happy face.",
    "Do a surprised face, put your hands on your hips, and end with a wink.",
    "Show your proud pose and then pretend you're asleep.",
    "Wink twice, then smile, and finish with a victory pose.",
    "Don't go to sleep. Instead, show me your thinking pose.",
    "Skip the battle stance and do a surprise face followed by a blink.",
    "Could you do your happy pose and your chin-rest pose in that order?",
  ],
  any: [
    "表演一个你会的动作给我看看",
    "你会什么动作，展示一下吧",
    "摆个造型让我看看",
    "让我看看你的拿手动作",
    "来个表情给我看看吧",
    "随便做一个你擅长的姿势",
    "秀一下你的本领",
    "能给我来一招吗",
    "给我表演一下你的形象动作",
    "展示一个动画效果",
    "Show me one of your poses.",
    "Can you demonstrate one of your animations?",
    "Strike a pose for me.",
    "Show me your signature move.",
    "Make a face for me.",
  ],
  series: [
    "把你会的动作连着表演几个给我看看",
    "能不能连摆几个不同的造型",
    "你会的动作轮流来一遍",
    "把会的动作全都展示一下",
    "小家伙，把你拿手的造型统统做一回",
    "所有你会的姿势给我挨个看一眼",
    "把你会摆的那些造型都演一遍吧",
    "能不能把会的动作串在一起表演",
    "把你最拿手的形象动作接连摆给我瞧瞧",
    "展示一套你拿手的表情和姿势",
    "给我连续展示三种你会的形象动作",
    "一口气来好几个你擅长的动作",
    "把你那些有趣的表情一个接一个放出来",
    "轮着摆一下你的各种形象",
    "做几个你最拿手的动作吧",
    "我想看你表演几招",
    "Go through a few of your poses in a row.",
    "Can you put on a little show with several of your animations?",
    "Show me all the poses you can do.",
    "Cycle through three of your best moves.",
    "Play your poses one after another.",
    "Let me see some of the moves you can do.",
    "Put together a sequence of your best poses.",
  ],
  idle: [
    "叉腰",
    "双手叉腰",
    "给我看看你双手叉腰的样子",
    "你把手放腰上站好",
    "把两只手撑在腰两侧",
    "摆回你平时站着的姿势",
    "小猪站直，两手放腰上",
    "Stand with your hands on your hips.",
    "Put both hands on your waist.",
    "Show me your usual hands-on-hips pose.",
    "Stand up straight with your arms akimbo.",
  ],
  blinking: [
    "眨眼",
    "给我眨眨眼",
    "我想看你眨一下眼睛",
    "闭一下眼睛再马上睁开",
    "冲我眨几下眼",
    "眼睛眨两下",
    "用眼睛俏皮地眨一下",
    "Would you blink for me?",
    "Blink a couple of times.",
    "Give me a wink.",
    "Open and close your eyes quickly.",
  ],
  thinking: [
    "托腮思考",
    "托下巴",
    "摆出托腮思考的样子",
    "表演一下你认真想事情的姿势",
    "双手托腮沉思",
    "做个琢磨事情的动作",
    "像认真思索一样撑着脑袋",
    "Do your thoughtful chin-rest pose.",
    "Can you look like you're deep in thought?",
    "Rest your chin on your hand.",
    "Pretend to be pondering something.",
  ],
  happy: [
    "开心的",
    "做个开心的样子",
    "做个开心的表情庆祝一下",
    "给我看看你高兴的样子",
    "给我一个灿烂的笑脸",
    "假装中奖了，开心起来",
    "欢呼庆祝一下",
    "Give me a happy celebration pose.",
    "Give me a big cheerful smile.",
    "Look really happy for me.",
    "Do your happy dance.",
  ],
  proud: [
    "得意的",
    "露出得意的表情",
    "做出自豪的表情",
    "给我摆个胜利的造型",
    "一脸得意洋洋的样子",
    "来个很骄傲的姿势",
    "像赢了比赛一样神气一点",
    "Can you strike a victory pose?",
    "Make a smug face.",
    "Show your proud expression.",
    "Look triumphant.",
  ],
  surprised: [
    "惊讶的",
    "表现得很吃惊",
    "露出吃惊的表情",
    "做个惊讶的样子",
    "能不能摆出吃惊的样子",
    "给我看看你惊讶的表情",
    "张大嘴，像是被吓了一跳",
    "装作听到意外消息的样子",
    "Show me your surprised face.",
    "Pretend you just got a huge surprise.",
    "Look shocked and open your mouth.",
  ],
  angry: [
    "生气的",
    "摆个战斗姿势",
    "摆出你生气的战斗姿势",
    "做个很生气准备打架的表情",
    "像要战斗一样气鼓鼓的",
    "来个愤怒的样子",
    "假装气得要打怪兽",
    "Show me your angry battle stance.",
    "Look angry and ready to fight.",
    "Make a furious face.",
    "Get into your fighting pose.",
  ],
  sleeping: [
    "装睡",
    "装睡给我看看",
    "假装你刚刚睡着",
    "能不能演得像是刚睡着",
    "可不可以像睡着了一样趴下",
    "你能像在做梦那样闭眼休息吗",
    "我想看你打个盹",
    "闭上眼睛做出睡觉的样子",
    "趴在枕头上假装打呼噜",
    "给我表演你睡觉的样子",
    "Can you pretend to fall asleep?",
    "Show me your sleeping pose.",
    "Pretend to take a nap.",
    "Lie down and look asleep.",
  ],
};

async function train() {
  const labels = Object.keys(examples) as (keyof typeof examples)[];
  const samples = labels.flatMap((label, target) =>
    examples[label].map((text) => ({ target, text }))
  );
  const encode = await loadPoseEncoder(
    resolve(import.meta.dirname, "../dist/pet-reactions")
  );
  const vectors: Float32Array[] = [];
  for (let offset = 0; offset < samples.length; offset += 16) {
    vectors.push(
      ...(await encode(samples.slice(offset, offset + 16).map(({ text }) => text)))
    );
  }

  // Center and scale the normalized embeddings before fitting a regularized softmax.
  const width = vectors[0]!.length;
  const mean = Float64Array.from(
    vectors[0]!,
    (_, i) => vectors.reduce((sum, vector) => sum + vector[i]!, 0) / vectors.length
  );
  const scale = 8;
  const features = vectors.map((vector) =>
    Float64Array.from([...vector.map((value, i) => scale * (value - mean[i]!)), 1])
  );
  const weights = labels.map(() => new Float64Array(width + 1));
  const rate = 0.7;
  const penalty = 0.001;
  for (let step = 0; step < 270; step++) {
    const gradient = labels.map(() => new Float64Array(width + 1));
    for (const [row, feature] of features.entries()) {
      const scores = weights.map((weight) =>
        weight.reduce((sum, coefficient, i) => sum + coefficient * feature[i]!, 0)
      );
      const max = Math.max(...scores);
      const exp = scores.map((score) => Math.exp(score - max));
      const total = exp.reduce((sum, value) => sum + value, 0);
      for (const [label, weightGradient] of gradient.entries()) {
        const error = exp[label]! / total - Number(label === samples[row]!.target);
        for (let i = 0; i <= width; i++) weightGradient[i]! += error * feature[i]!;
      }
    }
    for (const [label, weight] of weights.entries()) {
      for (let i = 0; i <= width; i++) {
        weight[i]! -=
          rate *
          (gradient[label]![i]! / samples.length +
            (i < width ? penalty * weight[i]! : 0));
      }
    }
  }
  const fitted = Object.fromEntries(
    labels.map((label, i) => {
      const row = weights[i]!;
      const coefficients = Array.from(row.slice(0, width), (value) => value * scale);
      const bias =
        row[width]! -
        coefficients.reduce((sum, coefficient, j) => sum + coefficient * mean[j]!, 0);
      return [label, [...coefficients, bias].map((value) => Number(value.toFixed(6)))];
    })
  );
  const json = Object.entries(fitted)
    .map(([label, row]) => `  ${JSON.stringify(label)}: ${JSON.stringify(row)}`)
    .join(",\n");
  await writeFile(
    resolve(
      import.meta.dirname,
      "../src/main/modules/desktop-pet/pose-classifier.json"
    ),
    `{\n${json}\n}\n`
  );
}

void train();
