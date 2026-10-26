shard scaling on 32 logical cores: TSV, 1000 msgs/request, 2 in flight per shard, one load process per shard

| shards | msgs/s | vs 1 shard |
|---|---|---|
| 1 | 1,963,432 | 1.00x |
| 2 | 3,928,817 | 2.00x |
| 4 | 6,756,252 | 3.44x |
| 8 | 8,266,797 | 4.21x |
