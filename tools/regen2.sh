cd $1 || exit 1; o=$(cat music_meta.js)
python3 tools/music.py && python3 tools/sfx.py && ffmpeg -loglevel error -y -i audio/music.wav -c:a aac -b:a 112k -movflags +faststart audio/music.m4a && rm audio/*.wav
[ "$o" = "$(cat music_meta.js)" ] && s=same || s=CHANGED; echo "RESULT $1 $s $(stat -c %s audio/music.m4a)"
