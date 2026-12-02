# Changelog

## [0.6.1](https://github.com/diegomarino/ddduck/compare/ddduck-v0.6.0...ddduck-v0.6.1) (2026-12-02)


### Bug Fixes

* apply the 2026-11-30 audit fixes backlog ([#49](https://github.com/diegomarino/ddduck/issues/49)) ([4c935b2](https://github.com/diegomarino/ddduck/commit/4c935b29f230a026182ec5376102974d2efb14e4))
* **generate:** replace the unreadable model graph SVG with a domain map and per-domain views ([#57](https://github.com/diegomarino/ddduck/issues/57)) ([a9510b6](https://github.com/diegomarino/ddduck/commit/a9510b6735285a9d04e76aa00a9e80fabc707fd9))
* **init:** honour an ancestor config outside Git ([#56](https://github.com/diegomarino/ddduck/issues/56)) ([7352b1f](https://github.com/diegomarino/ddduck/commit/7352b1f1cfca5f38e865bb00b6565c2acdfb4eb6))

## [0.6.0](https://github.com/diegomarino/ddduck/compare/ddduck-v0.5.0...ddduck-v0.6.0) (2026-11-25)


### Features

* **check:** name unknown fields and suggest upgrading ddduck ([#45](https://github.com/diegomarino/ddduck/issues/45)) ([5748a16](https://github.com/diegomarino/ddduck/commit/5748a16c8bab73983d609f4e9d155a0462522483))
* **check:** validate example products against their own models ([#44](https://github.com/diegomarino/ddduck/issues/44)) ([9082b4f](https://github.com/diegomarino/ddduck/commit/9082b4fe65af7e0c77ecb37b1475bbbb83a396bd))
* **model:** let relationships reference guarantees ([#42](https://github.com/diegomarino/ddduck/issues/42)) ([294290d](https://github.com/diegomarino/ddduck/commit/294290d096b40611cd36274f430675837dcb714b))

## [0.5.0](https://github.com/diegomarino/ddduck/compare/ddduck-v0.4.1...ddduck-v0.5.0) (2026-11-24)


### Features

* **config:** discover repository config in .config/, root, and .ddduck/ ([#40](https://github.com/diegomarino/ddduck/issues/40)) ([85d8979](https://github.com/diegomarino/ddduck/commit/85d89796d55db28626c4a5042c42000388a5c040)), closes [#35](https://github.com/diegomarino/ddduck/issues/35)
* **query:** add --include-relationships to query impact ([#37](https://github.com/diegomarino/ddduck/issues/37)) ([f3780fd](https://github.com/diegomarino/ddduck/commit/f3780fd510eaaff5eb31d40edf32a4523ed53e5a)), closes [#36](https://github.com/diegomarino/ddduck/issues/36)


### Bug Fixes

* **archify:** compact complete models and clarify overview ([#32](https://github.com/diegomarino/ddduck/issues/32)) ([17aad32](https://github.com/diegomarino/ddduck/commit/17aad328c678025cfb64a2c816e8b292dbfeafb3))

## [0.4.1](https://github.com/diegomarino/ddduck/compare/ddduck-v0.4.0...ddduck-v0.4.1) (2026-10-06)


### Bug Fixes

* **archify:** separate card titles from full descriptions ([#30](https://github.com/diegomarino/ddduck/issues/30)) ([3fd58cf](https://github.com/diegomarino/ddduck/commit/3fd58cf5bbf4d55c21e3e60f48b00e5c95496142))

## [0.4.0](https://github.com/diegomarino/ddduck/compare/ddduck-v0.3.2...ddduck-v0.4.0) (2026-10-06)


### Features

* **archify:** add optional model atlas and GitHub Pages publishing ([#26](https://github.com/diegomarino/ddduck/issues/26)) ([53d655f](https://github.com/diegomarino/ddduck/commit/53d655fac749c4a33c68d45629e51fd452c62028))
* **cli:** add confirmed npm global update command ([#24](https://github.com/diegomarino/ddduck/issues/24)) ([2e2694a](https://github.com/diegomarino/ddduck/commit/2e2694afa332517fe1cb757fa635b1fbc565f350))


### Bug Fixes

* **archify:** size atlas viewer to available viewport ([#28](https://github.com/diegomarino/ddduck/issues/28)) ([4a6029d](https://github.com/diegomarino/ddduck/commit/4a6029d2e22304d52ff47734f4acc1dff68879ef))

## [0.3.2](https://github.com/diegomarino/ddduck/compare/ddduck-v0.3.1...ddduck-v0.3.2) (2026-10-06)


### Documentation

* clarify domain boundaries and evidence review ([758fa44](https://github.com/diegomarino/ddduck/commit/758fa44b076ebe8bb7e698b03ae6678654d76046))

## [0.3.1](https://github.com/diegomarino/ddduck/compare/ddduck-v0.3.0...ddduck-v0.3.1) (2026-09-24)


### Documentation

* **skills:** drop legacy installer lock pin ([a49c5ed](https://github.com/diegomarino/ddduck/commit/a49c5ed39591659ce66a36d601b6819f5613b971))

## [0.3.0](https://github.com/diegomarino/ddduck/compare/ddduck-v0.2.0...ddduck-v0.3.0) (2026-09-23)


### Features

* add --version and -v to the ddduck CLI ([#16](https://github.com/diegomarino/ddduck/issues/16)) ([8681e60](https://github.com/diegomarino/ddduck/commit/8681e604ecd7bcad14153820d392db5b2c1a3ba9))
* delegate install skill to the skills CLI ([#15](https://github.com/diegomarino/ddduck/issues/15)) ([5a2069f](https://github.com/diegomarino/ddduck/commit/5a2069fe68e6aff2c431648e1bdba5fee44e0280)), closes [#12](https://github.com/diegomarino/ddduck/issues/12)


### Bug Fixes

* **skills:** give update-ddduck-specs an executable probe order ([#18](https://github.com/diegomarino/ddduck/issues/18)) ([09dbacc](https://github.com/diegomarino/ddduck/commit/09dbacc0ad85fb5ed0d1c341cc5058edbe77cd24))

## [0.2.0](https://github.com/diegomarino/ddduck/compare/ddduck-v0.1.2...ddduck-v0.2.0) (2026-09-22)


### Features

* add lightweight definition and change-review workflows ([#8](https://github.com/diegomarino/ddduck/issues/8)) ([17df7ac](https://github.com/diegomarino/ddduck/commit/17df7acc08064f2861e278cd8616d249ffceb61b))

## [0.1.2](https://github.com/diegomarino/ddduck/compare/ddduck-v0.1.1...ddduck-v0.1.2) (2026-08-06)


### Bug Fixes

* **check:** enforce lifecycle history, evidence anchors, and node placement ([235e7b7](https://github.com/diegomarino/ddduck/commit/235e7b703f66c2336254f39aa092fd4b8c93b923))
* **cli:** clearer root resolution, targeted errors, and safer operations ([279c398](https://github.com/diegomarino/ddduck/commit/279c398d1a2a4620e8a6bdbeff645f01c06d186e))
* **cli:** shell-quote the generated retry command and correct the unknown-id pointer ([2e0259e](https://github.com/diegomarino/ddduck/commit/2e0259e50c21bd0bc307eb7b93ad6b9956f6a15d))
* **evals:** run the shipped eval harness without devDependencies ([79762e2](https://github.com/diegomarino/ddduck/commit/79762e27980a0745c58c2ef313579bc3dbab60d4))
* exclude the generated CHANGELOG from the markdown lint and format gates ([#3](https://github.com/diegomarino/ddduck/issues/3)) ([1c50cf6](https://github.com/diegomarino/ddduck/commit/1c50cf60046c841080ee61d9072cf0dca5628a83))
* **generate:** honest generated views and tidy variant placement ([990a245](https://github.com/diegomarino/ddduck/commit/990a245d4108e0b8fef0df005e32fe58904759d0))


### Documentation

* align guides with actual CLI behavior ([d2143be](https://github.com/diegomarino/ddduck/commit/d2143be5266b9510dd5b7054914230df5db57f53))
* **scripts:** add purpose headers and JSDoc across the remaining scripts ([ec9e129](https://github.com/diegomarino/ddduck/commit/ec9e129aa8a53f780c8dc2f933403fe28482b38e))

## [0.1.1](https://github.com/diegomarino/ddduck/compare/ddduck-v0.1.0...ddduck-v0.1.1) (2026-08-05)


### Bug Fixes

* return a directory from findRepositoryRoot when no .git ancestor exists ([#1](https://github.com/diegomarino/ddduck/issues/1)) ([b145e57](https://github.com/diegomarino/ddduck/commit/b145e5703e98f7997bb48cca7644c733c6c51ec9))
