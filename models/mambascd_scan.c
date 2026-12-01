/* CPU forward recurrence, contiguous tensors in batch/channel/time order. */
#include <math.h>
void scan(int batch,int channels,int length,int groups,int n,
          float *u,float *dt,float *a,float *b,float *c,float *d,float *out){
    for(int i=0;i<batch;i++) for(int j=0;j<channels;j++){
        float state[n];
        for(int k=0;k<n;k++) state[k]=0;
        int offset=(i*channels+j)*length;
        int base=(i*groups+j/(channels/groups))*n;
        for(int t=0;t<length;t++){
            float v=u[offset+t], step=dt[offset+t], y=d[j]*v;
            for(int k=0;k<n;k++){
                int idx=(base+k)*length+t;
                state[k]=expf(step*a[j*n+k])*state[k]+step*b[idx]*v;
                y+=state[k]*c[idx];
            }
            out[offset+t]=y;
        }
    }
}
