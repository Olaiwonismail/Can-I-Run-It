# spec2model

Find out which open AI models your PC can run, how fast they will be, and which file to download.

```
npx spec2model
```

It reads your hardware, checks it against the newest models on Hugging Face, and lists the ones that fit, best first:

```
#   MODEL                    FIT        USE      TOK/S    NEEDS  SIZE  LICENSE
1   flint-v1.1               Excellent  General    ~15  26.0 GB   40B  Apache 2.0
2   LFM2.5-24B-A2B           Excellent  General    ~25  15.6 GB   24B  LFM 1.0
3   Qwen3-Coder-30B-A3B-I..  Excellent  Coding     ~16  20.0 GB   30B  Apache 2.0
```

Nothing about your PC is sent anywhere, and it works offline. If you search for a model that isn't in the list, only its name is sent to Hugging Face.

To check without installing anything, or to look up a [model](https://spec2model-docs.vercel.app/models/) or [graphics card](https://spec2model-docs.vercel.app/gpu/), use the [website](https://spec2model-docs.vercel.app/).

## Install

It runs on Windows, macOS and Linux, and needs Node 22 or newer. `npx spec2model` runs it without installing anything.

To keep it on your PC, run `npm install -g spec2model`. After that, `spec2model` is enough.

## Use

| Command | What you get |
| --- | --- |
| `npx spec2model` | The models that suit your PC |
| `npx spec2model qwen` | Only models matching a name or lab |
| `npx spec2model qwen3.5-9b` | Everything about one model |
| `npx spec2model llama3.1:8b` | The same for any other model, looked up on Hugging Face. A link works too |
| `npx spec2model --search coder` | Everything on Hugging Face with that name, not only the latest models |
| `npx spec2model --task coding --license open` | Models for one use. Also `--size` and `--fit` |
| `npx spec2model --gpu "RTX 4090" --ram 64` | The same check for a PC you don't own yet |
| `npx spec2model --ctx 32768` | Models that fit with longer conversations |
| `npx spec2model --measure` | A real speed test of your PC |
| `npx spec2model --plain` | A printed report |
| `npx spec2model --json` | Output for scripts |

`--help` lists the rest. If the logos show up as boxes, add `--ascii`.

In the interactive view, use the arrow keys to move and open a model, `/` to search (press Enter to include all of Hugging Face), `f` to filter, `m` to measure and `q` to quit. Press `?` for every key and what the words mean.

## Where your PC stands

The `Rank` line shows how your PC compares with other PCs for running AI, for example "55th percentile", which means it beats 55% of them. It comes from the monthly [Steam hardware survey](https://store.steampowered.com/hwsurvey/). The graphics card and memory are ranked straight from it. Valve does not publish which cards go with how much memory, so the whole-PC rank is an estimate. See the [full ranking](https://spec2model-docs.vercel.app/ranking/).

## How far to trust the speeds

They are estimates, usually within about 30% for short chats. For about 80 graphics cards and Apple chips they are scaled from published llama.cpp benchmarks ([CUDA](https://github.com/ggml-org/llama.cpp/discussions/15013), [Vulkan](https://github.com/ggml-org/llama.cpp/discussions/10879), [Apple](https://github.com/ggml-org/llama.cpp/discussions/4167)). For everything else they come from your memory speed. Each model's details say which one was used.

For real numbers, press `m` or run `--measure`. You need [Ollama](https://ollama.com) running with at least one downloaded model. It times that model for up to two minutes, then corrects the other speeds to match. Plug a laptop in and close heavy apps first.

The tool doesn't judge how good a model's answers are.

<details>
<summary><strong>What the ratings and numbers mean</strong></summary>

- **Fit**: Excellent writes 15 or more tokens a second, Good 6 or more. Limited is slower, or had to be squeezed below 4-bit to fit.
- **Memory needed**: the model file, plus memory for the conversation, plus 0.6 GB. About 20% of RAM is kept back for your system.
- **Speed**: how much data the model reads per token, against how fast your hardware reads it. Mixture-of-experts models read only part of themselves per token, so they are faster than their size suggests, but all of it still has to fit in memory. Low-power laptop chips (names ending in U) are rated at the speed they hold once warm. Reading a long prompt takes extra time that isn't counted.
- **Load on PC**: Light takes under 25% of your RAM, Medium under 50%, Heavy more. A model that sits entirely in video memory is Light.
- **Memory now** and **Disk now**: what is free at this moment. They don't change the fit. Models short of either are marked `*`. The disk check leaves 2 GB spare. Free video memory isn't checked.
- **Model limit** and **On your PC**: the longest conversation the model supports, and the longest that fits in your memory.
- **License**: the name the lab published. Read custom ones on the model's page.
- **Use**: taken from the model's name and its publisher's tags.
- **Order**: by fit, then size, speed, downloads and age. Older versions, specialist models and very small ones are left out unless you filter for them or little else fits.

</details>

<details>
<summary><strong>Limits</strong></summary>

- The list comes from the GGUF files published by Unsloth. Other models can be looked up by name, as long as someone has published a GGUF file. Models you looked up before are also found offline.
- Some systems don't report their RAM speed, such as virtual machines, WSL and older Linux without root. There the tool times the RAM for about half a second, which can come out a third too low on a warm or busy laptop. The output says when it did this. `--refresh` times it again.
- On Intel Macs only the processor is counted, because that is all Ollama uses there.
- Graphics cards missing from the built-in table get a guessed speed, marked "guessed".

</details>

<details>
<summary><strong>Where it keeps its files</strong></summary>

Everything is in `~/.cache/spec2model`: the model list (fetched again after 12 hours), models you looked up, your measured speed and your timed RAM speed. A copy of the list also comes with the install, so it works offline from the first run and says how old the list is.

</details>

## Development

```
npm test            run the tests
npm run build       bundle the interactive view (done for you when packing)
npm run snapshot    refresh the offline model list (done for you when publishing)
npm run survey      refresh the PC ranking from the monthly Steam survey
npm run page        rebuild the website in docs/ (its address is set in page/build.mjs)
```

The interactive view is built with [Ink](https://github.com/vadimdemedes/ink).

## License

MIT. Logos are trademarks of their owners and only show who made each model.

If spec2model helped you, [star the repo](https://github.com/Olaiwonismail/spec2model) so other people can find it.
