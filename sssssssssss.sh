pnpm build
rm -rf ../hexowen/*
mv ./dist/* ../hexowen/
cd ../hexowen/
git add .
git commit -m "rebuilding site $(date)"
git push
cd -
# 提示用户是否保持终端打开
read -p "是否保持终端打开？(y/n): " choice

# 根据用户的选择来判断是否退出终端
if [[ $choice == "n" || $choice == "N" ]]; then
  exit 0
fi