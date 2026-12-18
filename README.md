# kgCheckVIP · 酷狗概念版/豪华版 每日VIP

支持Cloudflare部署 & Docker部署

## 免责声明

> [!important]
>
> 1. 本项目仅供学习使用，请尊重版权，请勿利用此项目从事商业行为及非法用途!
> 2. 使用本项目的过程中可能会产生版权数据。对于这些版权数据，本项目不拥有它们的所有权。为了避免侵权，使用者务必在 24小时内清除使用本项目的过程中所产生的版权数据。
> 3. 由于使用本项目产生的包括由于本协议或由于使用或无法使用本项目而引起的任何性质的任何直接、间接、特殊、偶然或结果性损害（包括但不限于因商誉损失、停工、计算机故障或故障引起的损害赔偿，或任何及所有其他商业损害或损失）由使用者负责。
> 4. **禁止在违反当地法律法规的情况下使用本项目。** 对于使用者在明知或不知当地法律法规不允许的情况下使用本项目所造成的任何违法违规行为由使用者承担，本项目不承担由此造成的任何直接、间接、特殊、偶然或结果性责任。
> 5. 音乐平台不易，请尊重版权，支持正版。
> 6. 本项目仅用于对技术可行性的探索及研究，不接受任何商业（包括但不限于广告等）合作及捐赠。
> 7. 如果官方音乐平台觉得本项目不妥，可联系本项目更改或移除。

## 界面演示

- 首页
  ![首页](images/home.png)
- 管理员后台
  ![管理员后台](images/admin.png)
- 个人后台
  ![个人后台](images/personal.png)

## 部署方式

### Cloudflare部署

1. 登录Cloudflare，并创建数据库，名字推荐`kgcheckvip`
   并**复制数据库ID**
   ![](images/59e349972ee8c5386a75165a532105851168e397.png)

2. Fork本项目

3. 修改`wrangler.jsonc`文件

   - 将`database_id`的值改为步骤`1`复制的数据库ID
   - **不建议**直接在这里直接修改管理员密码`ADMIN_PASSWORD`，保持注释状态

   ![](images/780bab3edcc27c86a5689d3c2a245a99bbc67c5b.png)

4. 回到Cloudflare，创建Workers
   选中步骤`2`Fork的仓库，并下一步，项目名称推荐`kgcheckvip`，其他配置保持默认
   ![](images/29d900a53eec9d986d291bfd1a52b72a41bcb60b.png)
   ![](images/e09a9297a777f85cdfbca2ae4d404f1b7e4779a8.png)
   ![](images/6f16c5712b3b3224622bfd88de95ada79efca5eb.png)

5. 配置默认管理员密码（如果步骤`3`没有使用明文配置管理员密码）

   - 密钥填写`ADMIN_PASSWORD`，必须是这个，错一个字母都不行

   - 值填`你的密码`

   - 勾选输入框右侧的`密钥`选项框

   ![](images/ff2dc3098e9455f200aeaa778e294d0fc179a0ab.png)
   ![](images/d66350e09f82b8e1715c64d61103d03e73a34c4b.png)

6. 自行决定是否绑定域名
   注意：Cloudflare分配的`workers.dev`域名在大陆无法直接访问，需要

## 致谢

- 感谢 [cf-fg](https://github.com/wei1104/cf-kg)
- 感谢 [KGM-AUTO-CHECKIN](https://github.com/qfmc7040/KGM-AUTO-CHECKIN)
- 感谢 [kgcheckin](https://github.com/develop202/kgcheckin)
- 感谢 [KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi)
- 感谢 [大肥鱼](https://www.deepseek.com)
- 感谢 [反重力](https://antigravity.google)
